// Real-PostgreSQL checks that PGlite (single connection) cannot do: concurrent last-seat
// acceptances and concurrent duplicate requests (Task 06), start racing acceptance and leave
// racing acceptance (Task 07), duplicate fare finalization (Task 08), duplicate payment reports and cancel racing completion (Task 09), simultaneous membership
// decisions and suspension racing a seat acceptance (Task 11), account deletion racing acceptances and new actions (VROAM-14), concurrent push dispatcher claims (VROAM-16), ride chat sends racing removals, closes and retries (VROAM-21), people getting off an auto at the same moment (changelog 025), plus the full changelog round trip on a real server. Run with `npm run test:db:pg`.
//
// Uses locally installed PostgreSQL binaries (initdb, pg_ctl, psql; found on PATH or in
// PG_BIN) to create a throwaway cluster in the OS temp directory on a free localhost port,
// and deletes it afterwards. No Docker, and no existing server or database is touched.
// Skips (does not fail) when the binaries are not installed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { loadChangesets, STANDARD_POSTGRES, SUPABASE_DEFAULT_GRANTS, TEST_PIN_COLUMNS, TEST_PIN_VALUES } from './harness.mjs';

const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

function findBinDir() {
  const dirs = [process.env.PG_BIN, ...(process.env.PATH ?? '').split(delimiter)].filter(Boolean);
  return dirs.find((dir) => ['initdb', 'pg_ctl', 'psql'].every((b) => existsSync(join(dir, exe(b)))));
}

const binDir = findBinDir();
const bin = (name) => join(binDir, exe(name));

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

let dataDir;
let port;
const DB = 'vroam_test';

function run(cmd, args, input) {
  const result = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 120_000 });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${result.stderr}${result.stdout}`);
  }
  return result.stdout;
}

const psqlArgs = (db = DB) => [
  '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', db,
  '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
];

/** Runs SQL as the database owner and returns trimmed output lines. */
const sql = (text, db = DB) =>
  run(bin('psql'), psqlArgs(db), text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Starts a psql session without waiting; resolves with its exit code, output and duration. */
function session(text) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(bin('psql'), psqlArgs(), { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr, ms: Date.now() - started }));
    child.stdin.end(text);
  });
}

/** SQL that runs `body` in one transaction as a signed-in Supabase user. */
const asUser = (userId, body) => `
\\set VERBOSITY verbose
BEGIN;
SET LOCAL "request.jwt.claims" = '{"sub":"${userId}","role":"authenticated"}';
SET LOCAL ROLE authenticated;
${body}
COMMIT;
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca',
  community: '50000000-0000-4000-8000-00000000000a',
};
const riders = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`);

/** A fresh open ride with `seats` total (creator included) and one pending request per rider. */
function rideWithRequests(seats, requesters) {
  const ride = randomUUID();
  const requests = requesters.map(() => randomUUID());
  sql(`
    BEGIN;
    INSERT INTO public.rides (id, creator_id, origin, destination, departure_time, seats_limit, ride_type, split_method, ${TEST_PIN_COLUMNS})
    VALUES ('${ride}', '${ids.cara}', 'Borivali West', 'NMIMS', now() + interval '3 hours', ${seats}, 'cab', 'equal', ${TEST_PIN_VALUES});
    INSERT INTO public.ride_communities (ride_id, community_id) VALUES ('${ride}', '${ids.community}');
    ${requesters
      .map(
        (user, i) =>
          `INSERT INTO public.ride_requests (id, ride_id, user_id, origin, destination, ${TEST_PIN_COLUMNS}) VALUES ('${requests[i]}', '${ride}', '${user}', 'Kandivali West', 'NMIMS', ${TEST_PIN_VALUES});`,
      )
      .join('\n')}
    COMMIT;
  `);
  return { ride, requests };
}

const activeMembers = (ride) =>
  Number(sql(`SELECT count(*) FROM public.ride_members WHERE ride_id = '${ride}' AND status = 'active'`)[0]);

describe('real PostgreSQL (disposable cluster)', { skip: binDir ? false : 'PostgreSQL binaries not found (set PG_BIN)' }, () => {
  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'vroam-pg-'));
    port = await freePort();
    run(bin('initdb'), ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-locale']);
    // The server outlives pg_ctl; it must not inherit our pipes or spawnSync never returns.
    const start = spawnSync(
      bin('pg_ctl'),
      ['-D', dataDir, '-l', join(dataDir, 'server.log'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1`, 'start'],
      { stdio: 'ignore', timeout: 120_000 },
    );
    assert.equal(start.status, 0, `pg_ctl start failed; see ${join(dataDir, 'server.log')}`);
    sql(`CREATE DATABASE ${DB};`, 'postgres');
    sql(STANDARD_POSTGRES);
    sql(SUPABASE_DEFAULT_GRANTS);
  });

  after(() => {
    if (!dataDir) return;
    spawnSync(bin('pg_ctl'), ['-D', dataDir, '-m', 'immediate', '-w', 'stop']);
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('applies every changeset, rolls all back newest-first, and re-applies', () => {
    const changesets = loadChangesets();
    const apply = () => {
      for (const cs of changesets) sql(`BEGIN;\n${cs.sql}\nCOMMIT;`);
    };
    apply();
    for (const cs of [...changesets].reverse()) {
      assert.ok(cs.rollback.trim(), `${cs.id} has no rollback`);
      sql(`BEGIN;\n${cs.rollback}\nCOMMIT;`);
    }
    assert.deepEqual(sql(`SELECT count(*) FROM pg_tables WHERE schemaname = 'public'`), ['0']);
    apply();

    sql(`
      INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ${riders.map((r) => `('${r}')`).join(', ')};
      INSERT INTO public.profiles (id, display_name) VALUES ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara'),
        ${riders.map((r, i) => `('${r}', 'Rider ${i}')`).join(', ')};
      INSERT INTO public.communities (id, name, type, access_type, status, created_by)
        VALUES ('${ids.community}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES
        ('${ids.community}', '${ids.cara}', 'active'), ${riders.map((r) => `('${ids.community}', '${r}', 'active')`).join(', ')};
      -- Everyone has a phone number and UPI ID, as after setup since VROAM-25 (made up).
      INSERT INTO public.user_private_details (user_id, phone, upi_id)
        SELECT id, '+9190' || lpad((row_number() OVER (ORDER BY id))::text, 8, '0'),
               'rider' || row_number() OVER (ORDER BY id) || '@okaxis'
        FROM public.profiles;
      -- Everyone accepted the ride chat terms (VROAM-21).
      INSERT INTO public.chat_terms_acceptances (user_id, terms_version)
        SELECT id, public.ride_chat_terms_version() FROM public.profiles;
    `);
  });

  it('a second acceptance waits for the ride lock and then finds the ride full', async () => {
    const { ride, requests } = rideWithRequests(2, [riders[0], riders[1]]);
    const first = session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[0]}', true);\nSELECT pg_sleep(1.5);`),
    );
    await sleep(400); // the first transaction now holds the ride row lock
    const second = await session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[1]}', true);`),
    );
    const winner = await first;

    assert.equal(winner.code, 0, winner.stderr);
    assert.match(winner.stdout, /accepted/);
    assert.notEqual(second.code, 0);
    assert.match(second.stderr, /VRQ06/);
    assert.ok(second.ms >= 900, `second acceptance should have waited, took ${second.ms} ms`);
    assert.equal(activeMembers(ride), 2);
    assert.deepEqual(
      sql(`SELECT status FROM public.ride_requests WHERE ride_id = '${ride}' ORDER BY status`),
      ['accepted', 'pending'],
    );
  });

  it('simultaneous acceptances never overbook: exactly one wins the last seat', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { ride, requests } = rideWithRequests(2, riders.slice(0, 5));
      const results = await Promise.all(
        requests.map((request) =>
          session(asUser(ids.cara, `SELECT public.respond_to_join_request('${request}', true);`)),
        ),
      );
      const winners = results.filter((r) => r.code === 0);
      const losers = results.filter((r) => r.code !== 0);
      assert.equal(winners.length, 1, `round ${round}: ${results.map((r) => r.stderr).join('\n')}`);
      for (const loser of losers) assert.match(loser.stderr, /VRQ06/);
      assert.equal(activeMembers(ride), 2);
      assert.deepEqual(
        sql(
          `SELECT count(*) FROM public.notifications WHERE type = 'join_request_accepted'
             AND entity_id IN (SELECT id FROM public.ride_requests WHERE ride_id = '${ride}')`,
        ),
        ['1'],
      );
    }
  });

  it('two seats left and four simultaneous acceptances: exactly two win', async () => {
    const { ride, requests } = rideWithRequests(3, riders.slice(0, 4));
    const results = await Promise.all(
      requests.map((request) =>
        session(asUser(ids.cara, `SELECT public.respond_to_join_request('${request}', true);`)),
      ),
    );
    assert.equal(results.filter((r) => r.code === 0).length, 2);
    assert.equal(activeMembers(ride), 3);
  });

  it('simultaneous requests from one user leave a single pending request', async () => {
    const { ride } = rideWithRequests(4, []);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        session(
          asUser(
            riders[5],
            `SELECT request_id FROM public.request_to_join_with_locations('${randomUUID()}', '${ride}', 'Malad West', 'NMIMS', ${TEST_PIN_VALUES});`,
          ),
        ),
      ),
    );
    for (const r of results) assert.equal(r.code, 0, r.stderr);
    const returned = new Set(results.map((r) => r.stdout.trim()));
    assert.equal(returned.size, 1);
    assert.deepEqual(
      sql(`SELECT count(*) FROM public.ride_requests WHERE ride_id = '${ride}' AND user_id = '${riders[5]}'`),
      ['1'],
    );
  });
  const rideState = (ride) =>
    sql(`SELECT status || '|' || (started_at IS NOT NULL) FROM public.rides WHERE id = '${ride}'`)[0];

  it('an acceptance waiting behind an early start finds the ride started and the request closed', async () => {
    const { ride, requests } = rideWithRequests(4, [riders[0]]);
    const starting = session(asUser(ids.cara, `SELECT public.start_ride('${ride}');\nSELECT pg_sleep(1.5);`));
    await sleep(400); // start now holds the ride row lock
    const accept = await session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[0]}', true);`),
    );
    const started = await starting;

    assert.equal(started.code, 0, started.stderr);
    assert.notEqual(accept.code, 0);
    assert.match(accept.stderr, /VRQ03/);
    assert.ok(accept.ms >= 900, `acceptance should have waited, took ${accept.ms} ms`);
    assert.equal(rideState(ride), 'in_progress|true');
    assert.equal(activeMembers(ride), 1);
    assert.deepEqual(sql(`SELECT status FROM public.ride_requests WHERE id = '${requests[0]}'`), ['cancelled']);
  });

  it('a start waiting behind an acceptance keeps the new rider and starts with them', async () => {
    const { ride, requests } = rideWithRequests(4, [riders[0]]);
    const accepting = session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[0]}', true);\nSELECT pg_sleep(1.5);`),
    );
    await sleep(400);
    const started = await session(asUser(ids.cara, `SELECT public.start_ride('${ride}');`));
    const accepted = await accepting;

    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(started.code, 0, started.stderr);
    assert.ok(started.ms >= 900, `start should have waited, took ${started.ms} ms`);
    assert.equal(rideState(ride), 'in_progress|true');
    assert.equal(activeMembers(ride), 2);
    assert.deepEqual(
      sql(`SELECT count(*) FROM public.notifications WHERE type = 'ride_started' AND entity_id = '${ride}'`),
      ['1'],
    );
  });

  it('simultaneous start and acceptances: every rider joined before start, nothing accepted after', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { ride, requests } = rideWithRequests(4, riders.slice(0, 3));
      const results = await Promise.all([
        session(asUser(ids.cara, `SELECT public.start_ride('${ride}');`)),
        ...requests.map((request) =>
          session(asUser(ids.cara, `SELECT public.respond_to_join_request('${request}', true);`)),
        ),
      ]);
      const [start, ...accepts] = results;
      assert.equal(start.code, 0, start.stderr);
      for (const a of accepts) if (a.code !== 0) assert.match(a.stderr, /VRQ03/);
      const accepted = accepts.filter((a) => a.code === 0).length;

      assert.equal(rideState(ride), 'in_progress|true');
      assert.equal(activeMembers(ride), 1 + accepted);
      // Every accepted rider joined no later than the start; every other request was closed.
      assert.deepEqual(
        sql(`SELECT count(*) FROM public.ride_members m JOIN public.rides r ON r.id = m.ride_id
             WHERE m.ride_id = '${ride}' AND m.joined_at > r.started_at`),
        ['0'],
      );
      assert.deepEqual(
        sql(`SELECT count(*) FROM public.ride_requests WHERE ride_id = '${ride}' AND status = 'accepted'`),
        [String(accepted)],
      );
      assert.deepEqual(
        sql(`SELECT count(*) FROM public.ride_requests WHERE ride_id = '${ride}' AND status NOT IN ('accepted', 'cancelled')`),
        ['0'],
      );
    }
  });

  it('a start waiting behind a cancellation is refused and the ride stays cancelled', async () => {
    const { ride } = rideWithRequests(4, [riders[0]]);
    const cancelling = session(asUser(ids.cara, `SELECT public.cancel_ride('${ride}');\nSELECT pg_sleep(1.5);`));
    await sleep(400);
    const started = await session(asUser(ids.cara, `SELECT public.start_ride('${ride}');`));
    const cancelled = await cancelling;

    assert.equal(cancelled.code, 0, cancelled.stderr);
    assert.notEqual(started.code, 0);
    assert.match(started.stderr, /VRL01/);
    assert.equal(rideState(ride), 'cancelled|false');
    assert.deepEqual(
      sql(`SELECT count(*) FROM public.notifications WHERE type = 'ride_started' AND entity_id = '${ride}'`),
      ['0'],
    );
  });

  it('a rider leaving a locked ride while the creator accepts the waiting request never overbooks', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { ride, requests } = rideWithRequests(2, [riders[0], riders[1]]);
      sql(asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[0]}', true);`));
      assert.equal(rideState(ride), 'locked|false');
      const [left, accept] = await Promise.all([
        session(asUser(riders[0], `SELECT public.leave_ride('${ride}');`)),
        session(asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[1]}', true);`)),
      ]);
      assert.equal(left.code, 0, left.stderr);
      if (accept.code === 0) {
        // The leave went first and reopened the seat; the acceptance filled and re-locked it.
        assert.equal(rideState(ride), 'locked|false');
      } else {
        assert.match(accept.stderr, /VRQ06/);
        assert.equal(rideState(ride), 'open|false');
      }
      assert.ok(activeMembers(ride) <= 2);
    }
  });
  /** A started ride with the creator and the given riders, as the database owner. */
  function startedRide(riderIds) {
    const ride = randomUUID();
    sql(`
      BEGIN;
      INSERT INTO public.rides (id, creator_id, origin, destination, departure_time, seats_limit, ride_type, split_method, ${TEST_PIN_COLUMNS})
      VALUES ('${ride}', '${ids.cara}', 'Borivali West', 'NMIMS', now() + interval '3 hours', 4, 'cab', 'equal', ${TEST_PIN_VALUES});
      INSERT INTO public.ride_communities (ride_id, community_id) VALUES ('${ride}', '${ids.community}');
      ${riderIds
        .map(
          (user) =>
            `INSERT INTO public.ride_members (ride_id, user_id, origin, destination) VALUES ('${ride}', '${user}', 'Kandivali West', 'NMIMS');`,
        )
        .join("\n")}
      UPDATE public.rides SET status = 'in_progress', started_at = now() WHERE id = '${ride}';
      COMMIT;
    `);
    return ride;
  }
  const fareCounts = (ride) =>
    sql(`SELECT (SELECT count(*) FROM public.ride_fares WHERE ride_id = '${ride}') || '|' ||
                (SELECT count(*) FROM public.fare_shares WHERE ride_id = '${ride}') || '|' ||
                (SELECT count(*) FROM public.notifications WHERE type = 'fare_finalized' AND entity_id = '${ride}') || '|' ||
                (SELECT count(*) FROM public.notifications WHERE type = 'payment_due' AND entity_id = '${ride}')`)[0];

  it('simultaneous fare finalizations with the same amount write one fare and one set of shares', async () => {
    for (let round = 0; round < 5; round += 1) {
      const ride = startedRide([riders[0], riders[1]]);
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          session(asUser(ids.cara, `SELECT public.finalize_ride_fare('${ride}', 68400);`)),
        ),
      );
      for (const r of results) assert.equal(r.code, 0, r.stderr);
      const outcomes = results.map((r) => r.stdout.trim()).sort();
      assert.deepEqual(outcomes, ['already_finalized', 'already_finalized', 'already_finalized', 'finalized']);
      // One fare, three shares, two fare and two amount-due rider notifications.
      assert.equal(fareCounts(ride), '1|3|2|2');
      assert.deepEqual(
        sql(`SELECT sum(amount) FROM public.fare_shares WHERE ride_id = '${ride}'`),
        ['684.00'],
      );
    }
  });

  it('simultaneous finalizations with different amounts: one wins, the rest are refused or already done', async () => {
    for (let round = 0; round < 5; round += 1) {
      const ride = startedRide([riders[0]]);
      const amounts = [50000, 60000, 70000];
      const results = await Promise.all(
        amounts.map((paise) =>
          session(asUser(ids.cara, `SELECT public.finalize_ride_fare('${ride}', ${paise});`)),
        ),
      );
      const winners = results.filter((r) => r.code === 0 && r.stdout.trim() === 'finalized');
      assert.equal(winners.length, 1, results.map((r) => r.stderr).join("\n"));
      for (const r of results.filter((x) => x !== winners[0])) {
        assert.notEqual(r.code, 0);
        assert.match(r.stderr, /VRF03/);
      }
      const stored = sql(`SELECT actual_fare * 100 FROM public.ride_fares WHERE ride_id = '${ride}'`);
      assert.equal(stored.length, 1);
      assert.equal(fareCounts(ride), '1|2|1|1');
      assert.deepEqual(
        sql(`SELECT sum(amount) * 100 FROM public.fare_shares WHERE ride_id = '${ride}'`),
        stored,
      );
    }
  });
  /** A ride whose fare is entered (equal split of ₹300 among the creator and the riders). */
  function settlingRide(riderIds) {
    const ride = startedRide(riderIds);
    sql(asUser(ids.cara, `SELECT public.finalize_ride_fare('${ride}', 30000);`));
    return ride;
  }
  const paymentRows = (ride) =>
    sql(`SELECT p.status FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id WHERE s.ride_id = '${ride}' ORDER BY p.status`);

  it('two people getting off at the same moment: one stop is recorded, the other is told the ride changed (025)', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { ride, requests } = rideWithRequests(4, [riders[0], riders[1]]);
      for (const request of requests) sql(asUser(ids.cara, `SELECT public.respond_to_join_request('${request}', true);`));
      sql(asUser(ids.cara, `SELECT public.start_ride_with_meter('${ride}');`));
      const getOff = (rider, paise) =>
        session(
          asUser(
            rider,
            `SELECT public.record_meter_stop('${ride}', '${randomUUID()}', 0, ${paise},
               ARRAY(SELECT (p ->> 'member_id')::uuid FROM jsonb_array_elements(public.get_meter_ride('${ride}') -> 'people') p
                     WHERE (p ->> 'is_me')::boolean), NULL, false);`,
          ),
        );
      const results = await Promise.all([getOff(riders[0], 9000), getOff(riders[1], 9000)]);
      const refused = results.filter((r) => r.code !== 0);
      assert.equal(refused.length, 1, results.map((r) => r.stderr).join('\n'));
      assert.match(refused[0].stderr, /VRX03/);
      assert.deepEqual(
        sql(`SELECT count(*) || '|' || sum(share_paise) FROM public.meter_dues WHERE ride_id = '${ride}'`),
        ['1|3000'],
      );
    }
  });

  it('simultaneous first payment reports from one rider create one payment and one notification', async () => {
    for (let round = 0; round < 5; round += 1) {
      const ride = settlingRide([riders[0], riders[1]]);
      const results = await Promise.all(
        ['cash', 'cash', 'upi', 'cash'].map((method) =>
          session(asUser(riders[0], `SELECT public.report_payment('${ride}', '${method}');`)),
        ),
      );
      for (const r of results) assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(paymentRows(ride), ['payer_reported']);
      const notifications = Number(
        sql(`SELECT count(*) FROM public.notifications WHERE type = 'payment_reported' AND entity_id = '${ride}'`)[0],
      );
      // One per change actually made: the first report, plus one more if a later call switched the method.
      assert.ok(notifications >= 1 && notifications <= 3, `${notifications} notifications`);
    }
  });

  it('a rider cancelling while the creator ends the ride: the ride never ends with an unconfirmed payment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const ride = settlingRide([riders[0]]);
      sql(asUser(riders[0], `SELECT public.report_payment('${ride}', 'cash');`));
      const payment = sql(
        `SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id WHERE s.ride_id = '${ride}'`,
      )[0];
      const [cancelled, confirmedThenEnded] = await Promise.all([
        session(asUser(riders[0], `SELECT public.cancel_payment('${ride}');`)),
        session(asUser(ids.cara, `SELECT public.confirm_payment('${payment}');\nSELECT public.complete_ride('${ride}');`)),
      ]);
      const [status] = sql(`SELECT status FROM public.rides WHERE id = '${ride}'`);
      const [paymentStatus] = paymentRows(ride);
      if (status === 'completed') {
        assert.equal(paymentStatus, 'confirmed');
        assert.notEqual(cancelled.code, 0);
        assert.match(cancelled.stderr, /VRP05|VRP02/);
      } else {
        assert.equal(status, 'awaiting_settlement');
        assert.equal(paymentStatus, 'cancelled');
        assert.notEqual(confirmedThenEnded.code, 0);
        assert.match(confirmedThenEnded.stderr, /VRP05/);
      }
    }
  });
it('staff deciding one membership request at once: one decision, one audit row, one notification', async () => {
    sql(`INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin') ON CONFLICT DO NOTHING;`);
    for (let round = 0; round < 5; round += 1) {
      const community = randomUUID();
      sql(`
        INSERT INTO public.communities (id, name, type, access_type, status, created_by)
        VALUES ('${community}', 'Restricted ${round}', 'company', 'restricted', 'active', '${ids.admin}');
        INSERT INTO public.community_members (community_id, user_id, status) VALUES ('${community}', '${riders[0]}', 'pending');
      `);
      const [membership] = sql(`SELECT id FROM public.community_members WHERE community_id = '${community}'`);
      const results = await Promise.all(
        [true, false, true, false].map((approve) =>
          session(asUser(ids.admin, `SELECT public.admin_decide_membership('${membership}', ${approve}, 'round ${round}');`)),
        ),
      );
      const [status] = sql(`SELECT status FROM public.community_members WHERE id = '${membership}'`);
      assert.ok(['active', 'rejected'].includes(status), status);
      for (const r of results) {
        if (r.code === 0) assert.equal(r.stdout.trim(), status);
        else assert.match(r.stderr, /VRA04/);
      }
      assert.deepEqual(sql(`SELECT count(*) FROM public.admin_actions WHERE target_id = '${membership}'`), ['1']);
      assert.deepEqual(
        sql(`SELECT count(*) FROM public.notifications WHERE user_id = '${riders[0]}' AND entity_id = '${community}'`),
        ['1'],
      );
      assert.deepEqual(
        sql(`SELECT count(*) FROM public.community_membership_events WHERE membership_id = '${membership}'`),
        ['1'],
      );
    }
  });

  it('an acceptance waiting behind a suspension is refused; a suspension waiting behind an acceptance keeps the seat', async () => {
    sql(`INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin') ON CONFLICT DO NOTHING;`);
    const restore = (user) => sql(`UPDATE public.profiles SET status = 'active' WHERE id = '${user}';`);

    const first = rideWithRequests(3, [riders[1]]);
    const suspending = session(
      asUser(ids.admin, `SELECT public.admin_set_user_status('${riders[1]}', 'suspended', 'test');\nSELECT pg_sleep(1.5);`),
    );
    await sleep(500);
    const refused = await session(asUser(ids.cara, `SELECT public.respond_to_join_request('${first.requests[0]}', true);`));
    assert.equal((await suspending).code, 0);
    assert.notEqual(refused.code, 0, `ms=${refused.ms} out=${refused.stdout} err=${refused.stderr}`);
    assert.match(refused.stderr, /VRU02/);
    assert.ok(refused.ms >= 700, `acceptance took ${refused.ms}ms; it should wait for the suspension`);
    assert.equal(activeMembers(first.ride), 1);
    restore(riders[1]);

    const second = rideWithRequests(3, [riders[2]]);
    const accepting = session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${second.requests[0]}', true);\nSELECT pg_sleep(1.5);`),
    );
    await sleep(500);
    const suspended = await session(
      asUser(ids.admin, `SELECT public.admin_set_user_status('${riders[2]}', 'suspended', 'test');`),
    );
    const accepted = await accepting;
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(suspended.code, 0, suspended.stderr);
    assert.ok(suspended.ms >= 700, `suspension took ${suspended.ms}ms; it should wait for the acceptance`);
    assert.equal(activeMembers(second.ride), 2);
    restore(riders[2]);
  });

  /** A new active community member with no rides (VROAM-14 account deletion tests). */
  const freshUser = (name) => {
    const user = randomUUID();
    sql(`
      INSERT INTO auth.users (id, email) VALUES ('${user}', '${user}@example.test');
      INSERT INTO auth.sessions (id, user_id) VALUES (gen_random_uuid(), '${user}');
      INSERT INTO public.profiles (id, display_name) VALUES ('${user}', '${name}');
      INSERT INTO public.user_private_details (user_id, phone, upi_id)
        VALUES ('${user}', '+9191' || lpad((abs(hashtext('${user}')) % 100000000)::text, 8, '0'), 'fresh.' || left(md5('${user}'), 8) || '@okaxis');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES ('${ids.community}', '${user}', 'active');
    `);
    return user;
  };
  const deleted = (user) => sql(`SELECT count(*) FROM public.account_deletions WHERE user_id = '${user}'`)[0] === '1';
  const profileOf = (user) => sql(`SELECT display_name || '|' || status FROM public.profiles WHERE id = '${user}'`)[0];

  it('deleting and a seat acceptance: whichever commits first wins, the other is refused', async () => {
    // The acceptance commits first: the rider now holds a seat, so deletion is refused.
    const seated = freshUser('Accepted first');
    const first = rideWithRequests(3, [seated]);
    const accepting = session(
      asUser(ids.cara, `SELECT public.respond_to_join_request('${first.requests[0]}', true);\nSELECT pg_sleep(1.5);`),
    );
    await sleep(500);
    const refused = await session(asUser(seated, 'SELECT public.delete_my_account();'));
    assert.equal((await accepting).code, 0);
    assert.match(refused.stderr, /VRD02/, refused.stderr);
    assert.ok(refused.ms >= 700, `deletion took ${refused.ms}ms; it should wait for the acceptance`);
    assert.equal(deleted(seated), false, 'the refused deletion wrote nothing');
    assert.equal(profileOf(seated), 'Accepted first|active');
    assert.equal(activeMembers(first.ride), 2);

    // Deletion commits first: the pending request is withdrawn, so the acceptance fails.
    const leaving = freshUser('Deleted first');
    const second = rideWithRequests(3, [leaving]);
    const deleting = session(asUser(leaving, 'SELECT public.delete_my_account();\nSELECT pg_sleep(1.5);'));
    await sleep(500);
    const accepted = await session(asUser(ids.cara, `SELECT public.respond_to_join_request('${second.requests[0]}', true);`));
    assert.equal((await deleting).code, 0, 'deletion succeeded');
    assert.notEqual(accepted.code, 0, accepted.stdout);
    assert.ok(accepted.ms >= 700, `acceptance took ${accepted.ms}ms; it should wait for the deletion`);
    assert.equal(deleted(leaving), true);
    assert.equal(activeMembers(second.ride), 1);
  });

  it('deleting racing a new ride, a seat acceptance and a staff approval: no deadlock, never deleted with anything open', async () => {
    sql(`INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin') ON CONFLICT DO NOTHING;`);
    for (let round = 0; round < 4; round += 1) {
      const user = freshUser(`Racing ${round}`);
      const { ride, requests } = rideWithRequests(4, [user]);
      const community = randomUUID();
      sql(`
        INSERT INTO public.communities (id, name, type, access_type, status, created_by)
        VALUES ('${community}', 'Deletion race ${round}', 'company', 'restricted', 'active', '${ids.admin}');
        INSERT INTO public.community_members (community_id, user_id, status) VALUES ('${community}', '${user}', 'pending');
      `);
      const [membership] = sql(`SELECT id FROM public.community_members WHERE community_id = '${community}'`);
      const results = await Promise.all([
        session(asUser(user, 'SELECT public.delete_my_account();')),
        session(
          asUser(
            user,
            `SELECT public.create_ride_with_locations(gen_random_uuid(), 'Andheri', 'NMIMS', now() + interval '4 hours', 2, 'auto', 'equal', NULL, NULL, ARRAY['${ids.community}']::uuid[], ${TEST_PIN_VALUES});`,
          ),
        ),
        session(asUser(ids.cara, `SELECT public.respond_to_join_request('${requests[0]}', true);`)),
        session(asUser(ids.admin, `SELECT public.admin_decide_membership('${membership}', true, 'race');`)),
      ]);
      for (const r of results) assert.doesNotMatch(r.stderr, /deadlock/);
      const [deleting] = results;
      const openRides = sql(`SELECT count(*) FROM public.rides WHERE creator_id = '${user}' AND status = 'open'`)[0];
      const seats = sql(`SELECT count(*) FROM public.ride_members WHERE user_id = '${user}' AND status = 'active'`)[0];
      if (deleting.code === 0) {
        assert.equal(deleted(user), true);
        assert.equal(profileOf(user), 'Deleted user|blocked');
        assert.equal(openRides, '0', 'no ride got in after deletion');
        assert.equal(seats, '0', 'no seat got in after deletion');
        assert.deepEqual(sql(`SELECT status FROM public.community_members WHERE id = '${membership}'`), ['left']);
        assert.deepEqual(sql(`SELECT count(*) FROM auth.sessions WHERE user_id = '${user}'`), ['0']);
      } else {
        // A ride or seat committed first, so deletion was refused and changed nothing.
        assert.match(deleting.stderr, /VRD02/, deleting.stderr);
        assert.equal(deleted(user), false);
        assert.equal(profileOf(user), `Racing ${round}|active`);
        assert.ok(openRides !== '0' || seats !== '0', 'a refusal means something open got in first');
      }
      assert.ok(activeMembers(ride) <= 2);
    }
  });

  it('two push dispatcher runs never claim the same queued push (VROAM-16)', async () => {
    const user = freshUser('Push target');
    sql(`
      DELETE FROM public.push_deliveries;
      INSERT INTO public.push_devices (user_id, token, platform) VALUES
        ('${user}', 'ExponentPushToken[pg-a]', 'android'), ('${user}', 'ExponentPushToken[pg-b]', 'android');
      INSERT INTO public.notifications (user_id, type, title, message)
        SELECT '${user}', 'ride_started', 'Ride update', 'Ride ' || g FROM generate_series(1, 30) g;
    `);
    assert.deepEqual(sql(`SELECT count(*) FROM public.push_deliveries WHERE status = 'queued'`), ['60']);
    const claim = () =>
      session('BEGIN;\nSELECT delivery_id FROM public.claim_push_deliveries(40);\nSELECT pg_sleep(0.8);\nCOMMIT;\n');
    const results = await Promise.all([claim(), claim()]);
    const claimed = results.flatMap((r) => {
      assert.equal(r.code, 0, r.stderr);
      return r.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^[0-9a-f-]{36}$/.test(l));
    });
    assert.equal(claimed.length, 60, 'every queued push was claimed by exactly one run');
    assert.equal(new Set(claimed).size, 60, 'no push was claimed twice');
    assert.deepEqual(
      sql(`SELECT count(*) FROM public.push_deliveries WHERE status = 'sending' AND attempts = 1`),
      ['60'],
    );
  });

  it('simultaneous geo-search reservations never pass 4 in a second and are all counted (VROAM-17)', async () => {
    sql('DELETE FROM public.geo_usage_user; DELETE FROM public.geo_usage_global;');
    const users = Array.from({ length: 12 }, () => randomUUID());
    const results = await Promise.all(users.map((u) => session(`SELECT public.reserve_geo_request('${u}');\n`)));
    const outcomes = results.map((r) => {
      assert.equal(r.code, 0, r.stderr);
      return r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => /^(ok|global_rate)$/.test(l));
    });
    const ok = outcomes.filter((o) => o === 'ok').length;
    assert.equal(ok + outcomes.filter((o) => o === 'global_rate').length, 12, outcomes.join(','));
    assert.ok(ok >= 1);
    const [maxSecond, seconds, hours, days] = sql(`SELECT
      (SELECT coalesce(max(requests), 0) FROM public.geo_usage_global WHERE window_kind = 'second'),
      (SELECT coalesce(sum(requests), 0) FROM public.geo_usage_global WHERE window_kind = 'second'),
      (SELECT coalesce(sum(requests), 0) FROM public.geo_usage_global WHERE window_kind = 'hour'),
      (SELECT coalesce(sum(requests), 0) FROM public.geo_usage_user WHERE window_kind = 'day')`)[0].split('|');
    assert.ok(Number(maxSecond) <= 4, `at most 4 in one second, got ${maxSecond}`);
    assert.deepEqual([seconds, hours, days].map(Number), [ok, ok, ok], 'every reservation counted once everywhere');
  });

  // VROAM-21: ride chat sends against ride changes. Sends take the ride row lock shared and
  // ride changes take it exclusively, so each commits wholly before or after the other.
  function chatRide(riderIds) {
    const ride = randomUUID();
    sql(`
      BEGIN;
      INSERT INTO public.rides (id, creator_id, origin, destination, departure_time, seats_limit, ride_type, split_method, ${TEST_PIN_COLUMNS})
      VALUES ('${ride}', '${ids.cara}', 'Borivali West', 'NMIMS', now() + interval '3 hours', 4, 'cab', 'equal', ${TEST_PIN_VALUES});
      INSERT INTO public.ride_communities (ride_id, community_id) VALUES ('${ride}', '${ids.community}');
      ${riderIds
        .map(
          (user) =>
            `INSERT INTO public.ride_members (ride_id, user_id, origin, destination) VALUES ('${ride}', '${user}', 'Kandivali West', 'NMIMS');`,
        )
        .join('\n')}
      COMMIT;
    `);
    return ride;
  }
  const sendSql = (ride, body, clientId = randomUUID()) =>
    `SELECT message_id || '|' || seq FROM public.send_ride_message('${ride}', '${clientId}', '${body}');`;
  const chatLines = (ride) =>
    sql(`SELECT m.kind || ':' || p.display_name || coalesce(':' || m.body, '') FROM public.ride_messages m
         JOIN public.profiles p ON p.id = m.sender_id WHERE m.ride_id = '${ride}' ORDER BY m.seq`);
  const seatId = (ride, user) =>
    sql(`SELECT id FROM public.ride_members WHERE ride_id = '${ride}' AND user_id = '${user}' AND status = 'active'`)[0];

  it('a send waiting behind a removal is refused; a removal waiting behind a send comes after it (VROAM-21)', async () => {
    const ride = chatRide([riders[0], riders[1]]);
    const removal = session(asUser(ids.cara, `SELECT public.remove_ride_member('${seatId(ride, riders[0])}');\nSELECT pg_sleep(1.5);`));
    await sleep(400);
    const lateSend = await session(asUser(riders[0], sendSql(ride, 'Am I still in?')));
    assert.equal((await removal).code, 0);
    assert.notEqual(lateSend.code, 0);
    assert.match(lateSend.stderr, /VRM01/);
    assert.ok(lateSend.ms >= 900, `the send should have waited, took ${lateSend.ms} ms`);

    const send = session(asUser(riders[1], `${sendSql(ride, 'Leaving soon')}\nSELECT pg_sleep(1.5);`));
    await sleep(400);
    const lateRemoval = await session(asUser(ids.cara, `SELECT public.remove_ride_member('${seatId(ride, riders[1])}');`));
    const sent = await send;
    assert.equal(sent.code, 0, sent.stderr);
    assert.equal(lateRemoval.code, 0, lateRemoval.stderr);
    assert.ok(lateRemoval.ms >= 900, `the removal should have waited, took ${lateRemoval.ms} ms`);
    assert.deepEqual(chatLines(ride), [
      'joined:Rider 0',
      'joined:Rider 1',
      'removed:Rider 0',
      'text:Rider 1:Leaving soon',
      'removed:Rider 1',
    ]);
    // The message was signalled to Rider 1 (still seated then); the line after it was not.
    const signalled = (user, seq) =>
      sql(`SELECT count(*) FROM realtime.messages WHERE topic = 'ride-chat-user:${user}' AND event = 'message'
           AND payload ->> 'rideId' = '${ride}' AND (payload ->> 'seq')::int = ${seq}`)[0];
    assert.equal(signalled(riders[1], 4), '1');
    assert.equal(signalled(riders[1], 5), '0');
  });

  it('sends racing a cancellation or completion: a send either commits before the close or is refused (VROAM-21)', async () => {
    for (let round = 0; round < 5; round += 1) {
      const cancelled = chatRide([riders[0]]);
      const completed = settlingRide([]);
      const results = await Promise.all([
        session(asUser(riders[0], sendSql(cancelled, `c${round}`))),
        session(asUser(ids.cara, `SELECT public.cancel_ride('${cancelled}');`)),
        session(asUser(ids.cara, sendSql(completed, `d${round}`))),
        session(asUser(ids.cara, `SELECT public.complete_ride('${completed}');`)),
      ]);
      assert.equal(results[1].code, 0, results[1].stderr);
      assert.equal(results[3].code, 0, results[3].stderr);
      for (const [ride, send] of [
        [cancelled, results[0]],
        [completed, results[2]],
      ]) {
        const closedSeq = Number(
          sql(`SELECT (payload ->> 'seq')::int FROM realtime.messages WHERE event = 'closed'
               AND payload ->> 'rideId' = '${ride}' LIMIT 1`)[0],
        );
        const texts = sql(`SELECT seq FROM public.ride_messages WHERE ride_id = '${ride}' AND kind = 'text'`).map(Number);
        if (send.code === 0) {
          assert.equal(texts.length, 1);
          assert.ok(texts[0] <= closedSeq, `message ${texts[0]} after the close at ${closedSeq}`);
        } else {
          assert.match(send.stderr, /VRM02/);
          assert.deepEqual(texts, []);
        }
      }
    }
  });

  it('simultaneous retries of one message store it once; simultaneous senders get distinct numbers (VROAM-21)', async () => {
    const ride = chatRide([riders[0], riders[1], riders[2]]);
    const clientId = randomUUID();
    const retries = await Promise.all(
      Array.from({ length: 4 }, () => session(asUser(riders[0], sendSql(ride, 'Only once', clientId)))),
    );
    const returned = retries.map((r) => {
      assert.equal(r.code, 0, r.stderr);
      return r.stdout.trim();
    });
    assert.equal(new Set(returned).size, 1, returned.join(', '));
    assert.deepEqual(sql(`SELECT count(*) FROM public.ride_messages WHERE ride_id = '${ride}' AND kind = 'text'`), ['1']);

    const senders = [ids.cara, riders[0], riders[1], riders[2], riders[0], riders[1]];
    const sends = await Promise.all(senders.map((u, i) => session(asUser(u, sendSql(ride, `n${i}`)))));
    for (const r of sends) assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(
      sql(`SELECT seq FROM public.ride_messages WHERE ride_id = '${ride}' ORDER BY seq`).map(Number),
      Array.from({ length: 10 }, (_, i) => i + 1),
      'three joined lines, one retried message and six sends, numbered without gaps',
    );
    assert.deepEqual(sql(`SELECT last_seq FROM public.ride_chats WHERE ride_id = '${ride}'`), ['10']);
  });

  it('simultaneous sends from one person stop at the 10-a-minute limit exactly (VROAM-21)', async () => {
    const ride = chatRide([riders[3]]);
    const sends = await Promise.all(Array.from({ length: 12 }, (_, i) => session(asUser(riders[3], sendSql(ride, `burst ${i}`)))));
    const refused = sends.filter((r) => r.code !== 0);
    assert.equal(sends.length - refused.length, 10);
    for (const r of refused) assert.match(r.stderr, /VRM05/);
    assert.deepEqual(
      sql(`SELECT count(*) FROM public.ride_messages WHERE sender_id = '${riders[3]}' AND kind = 'text'`),
      ['10'],
    );
  });
});
