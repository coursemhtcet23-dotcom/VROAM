// Changelog 007 (Task 06): join requests, withdrawal, creator decisions, RLS with separate
// users. Run with `npm run test:db` (no Docker; see harness.mjs). Real concurrent acceptance
// on a disposable PostgreSQL cluster is in concurrency.pgtest.mjs (`npm run test:db:pg`).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  TEST_PIN_COLUMNS,
  TEST_PIN_VALUES,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const task06 = changesets.filter((cs) => cs.file.endsWith('007-join-requests.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  eve: '00000000-0000-4000-8000-00000000000e', // no community
  pat: '00000000-0000-4000-8000-0000000000fa', // pending membership only
  noProfile: '00000000-0000-4000-8000-0000000000ff',
  a: '40000000-0000-4000-8000-00000000000a',
  restricted: '40000000-0000-4000-8000-00000000000c',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('changelog 007 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  it('applies, rolls back 007, and re-applies', async () => {
    assert.deepEqual(
      task06.map((cs) => cs.id),
      [
        'vroam:023-ride-request-key',
        'vroam:024-ride-request-privileges-and-rls-policies',
        'vroam:025-join-request-functions',
      ],
    );
    await applyChangesets(db, changesets);
    await rollbackChangesets(db, task06);
    const fns = await db.query(
      `SELECT proname FROM pg_proc WHERE proname IN
       ('request_to_join', 'withdraw_join_request', 'respond_to_join_request', 'list_ride_requests', 'get_my_join_request')`,
    );
    assert.equal(fns.rows.length, 0);
    const column = await db.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'ride_requests' AND column_name = 'client_request_id'`,
    );
    assert.equal(column.rows.length, 0);
    const policies = await db.query(`SELECT 1 FROM pg_policies WHERE tablename = 'ride_requests'`);
    assert.equal(policies.rows.length, 0);
    await applyChangesets(db, task06);
  });
});

describe('join requests (changelog 007)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const createRide = (userId, { seats = 4, departure = hoursFromNow(3) } = {}) =>
    as(userId, (tx) =>
      tx.query('SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
        randomUUID(),
        'Borivali West',
        'NMIMS',
        departure,
        seats,
        'cab',
        'equal',
        'Outside Gate 1',
        null,
        [ids.a],
        ...TEST_PINS,
      ]),
    ).then((r) => r.rows[0].id);
  const request = (userId, rideId, { key = randomUUID(), origin = 'Kandivali West', destination = 'NMIMS' } = {}) =>
    as(userId, (tx) =>
      tx.query('SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, rideId, origin, destination, ...TEST_PINS]),
    ).then((r) => r.rows[0]);
  const withdraw = (userId, requestId) =>
    as(userId, (tx) => tx.query('SELECT public.withdraw_join_request($1) AS s', [requestId])).then(
      (r) => r.rows[0].s,
    );
  const respond = (userId, requestId, accept) =>
    as(userId, (tx) =>
      tx.query('SELECT public.respond_to_join_request($1, $2) AS s', [requestId, accept]),
    ).then((r) => r.rows[0].s);
  const inbox = (userId, rideId) =>
    as(userId, (tx) => tx.query('SELECT * FROM public.list_ride_requests($1)', [rideId])).then(
      (r) => r.rows,
    );
  const myRequest = (userId, rideId) =>
    as(userId, (tx) => tx.query('SELECT * FROM public.get_my_join_request($1)', [rideId])).then(
      (r) => r.rows[0],
    );
  const filled = async (rideId) =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM public.ride_members WHERE ride_id = $1 AND status = 'active'`,
        [rideId],
      )
    ).rows[0].n;
  const notifications = async (type, entityId) =>
    (
      await db.query(
        'SELECT user_id FROM public.notifications WHERE type = $1 AND entity_id = $2',
        [type, entityId],
      )
    ).rows;

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    // Test fixtures only, created as the database owner.
    await db.exec(`
      INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.alice}'),
        ('${ids.bob}'), ('${ids.dave}'), ('${ids.eve}'), ('${ids.pat}'), ('${ids.noProfile}');
      INSERT INTO public.profiles (id, display_name) VALUES
        ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.alice}', 'Alice Iyer'),
        ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave'), ('${ids.eve}', 'Eve'), ('${ids.pat}', 'Pat');
      INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
        ('${ids.alice}', '+919888888888', 'alice@okicici');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
        ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
        ('${ids.restricted}', 'Gamma', 'college', 'restricted', 'active', '${ids.admin}');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES
        ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
        ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active'),
        ('${ids.restricted}', '${ids.pat}', 'pending');
    `);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot call any join-request function', async () => {
      const id = randomUUID();
      for (const sql of [
        `SELECT * FROM public.request_to_join('${id}', '${id}', 'A', 'B')`,
        `SELECT public.withdraw_join_request('${id}')`,
        `SELECT public.respond_to_join_request('${id}', true)`,
        `SELECT * FROM public.list_ride_requests('${id}')`,
        `SELECT * FROM public.get_my_join_request('${id}')`,
      ]) {
        assert.equal(await sqlStateOf(as(null, (tx) => tx.query(sql))), '42501', sql);
      }
    });

    it('requires a profile', async () => {
      const ride = await createRide(ids.cara);
      assert.equal(await sqlStateOf(request(ids.noProfile, ride)), 'P0002');
    });

    for (const [label, sql] of [
      [
        'insert a request directly',
        `INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, ${TEST_PIN_COLUMNS}) VALUES (gen_random_uuid(), '${ids.alice}', 'A', 'B', ${TEST_PIN_VALUES})`,
      ],
      ['accept a request directly', `UPDATE public.ride_requests SET status = 'accepted'`],
      ['delete request history', 'DELETE FROM public.ride_requests'],
      [
        'add themselves as a rider',
        `INSERT INTO public.ride_members (ride_id, user_id, origin, destination) VALUES (gen_random_uuid(), '${ids.alice}', 'A', 'B')`,
      ],
    ]) {
      it(`a signed-in user cannot ${label}`, async () => {
        assert.equal(await sqlStateOf(as(ids.alice, (tx) => tx.query(sql))), '42501');
      });
    }
  });

  describe('requesting', () => {
    it('creates a pending request that reserves no seat and notifies the creator', async () => {
      const ride = await createRide(ids.cara);
      const r = await request(ids.alice, ride, { origin: '  Kandivali West ', destination: ' NMIMS (Via Park) ' });
      assert.equal(r.status, 'pending');
      assert.equal(await filled(ride), 1);
      const row = (await db.query('SELECT * FROM public.ride_requests WHERE id = $1', [r.request_id])).rows[0];
      assert.equal(row.user_id, ids.alice);
      assert.equal(row.origin, 'Kandivali West');
      assert.equal(row.destination, 'NMIMS (Via Park)');
      assert.deepEqual(await notifications('join_request_received', r.request_id), [{ user_id: ids.cara }]);
      const mine = await myRequest(ids.alice, ride);
      assert.equal(mine.id, r.request_id);
      assert.equal(mine.status, 'pending');
    });

    it('refuses the creator’s own ride', async () => {
      const ride = await createRide(ids.cara);
      assert.equal(await sqlStateOf(request(ids.cara, ride)), 'VRQ02');
    });

    it('hides rides from users outside the audience like missing rides', async () => {
      const ride = await createRide(ids.cara);
      assert.equal(await sqlStateOf(request(ids.eve, ride)), 'VRR10'); // no community
      assert.equal(await sqlStateOf(request(ids.pat, ride)), 'VRR10'); // pending membership
      assert.equal(await sqlStateOf(request(ids.alice, randomUUID())), 'VRR10');
    });

    it('validates pickup and drop-off labels', async () => {
      const ride = await createRide(ids.cara);
      for (const [origin, destination] of [
        ['  ', 'NMIMS'],
        ['NMIMS', 'nmims'],
        ['x'.repeat(121), 'NMIMS'],
        [null, 'NMIMS'],
      ]) {
        assert.equal(await sqlStateOf(request(ids.alice, ride, { origin, destination })), 'VRQ01');
      }
    });

    it('refuses rides that are not open or already departed', async () => {
      const ride = await createRide(ids.cara);
      await db.query(`UPDATE public.rides SET status = 'cancelled' WHERE id = $1`, [ride]);
      assert.equal(await sqlStateOf(request(ids.alice, ride)), 'VRQ03');
      await db.query(
        `UPDATE public.rides SET status = 'open', departure_time = now() - interval '1 minute' WHERE id = $1`,
        [ride],
      );
      assert.equal(await sqlStateOf(request(ids.alice, ride)), 'VRQ03');
    });

    it('is idempotent per key and never creates a second pending request', async () => {
      const ride = await createRide(ids.cara);
      const key = randomUUID();
      const first = await request(ids.alice, ride, { key });
      const retry = await request(ids.alice, ride, { key });
      const otherKey = await request(ids.alice, ride);
      assert.equal(retry.request_id, first.request_id);
      assert.equal(otherKey.request_id, first.request_id);
      const rows = await db.query('SELECT count(*)::int AS n FROM public.ride_requests WHERE ride_id = $1', [ride]);
      assert.equal(rows.rows[0].n, 1);
      assert.equal((await notifications('join_request_received', first.request_id)).length, 1);
    });
  });

  describe('RLS with separate users', () => {
    let ride;
    let aliceReq;
    let bobReq;

    beforeEach(async () => {
      ride = await createRide(ids.cara);
      aliceReq = (await request(ids.alice, ride)).request_id;
      bobReq = (await request(ids.bob, ride, { origin: 'Malad West' })).request_id;
    });

    it('a requester reads only their own requests', async () => {
      const seen = await as(ids.alice, (tx) =>
        tx.query('SELECT id, user_id FROM public.ride_requests WHERE ride_id = $1', [ride]),
      );
      assert.deepEqual(seen.rows, [{ id: aliceReq, user_id: ids.alice }]);
      assert.equal((await myRequest(ids.bob, ride)).id, bobReq);
    });

    it('the creator reads every request on their ride; nobody else can list them', async () => {
      const seen = await as(ids.cara, (tx) =>
        tx.query('SELECT id FROM public.ride_requests WHERE ride_id = $1 ORDER BY requested_at', [ride]),
      );
      assert.deepEqual(
        seen.rows.map((r) => r.id),
        [aliceReq, bobReq],
      );
      const listed = await inbox(ids.cara, ride);
      assert.deepEqual(
        listed.map((r) => [r.requester_name, r.origin, r.status]),
        [
          ['Alice Iyer', 'Kandivali West', 'pending'],
          ['Bob Mehta', 'Malad West', 'pending'],
        ],
      );
      assert.ok(!JSON.stringify(listed).includes('+919888888888'));
      assert.ok(!JSON.stringify(listed).includes('alice@okicici'));
      assert.equal(await sqlStateOf(inbox(ids.alice, ride)), 'VRR10');
      assert.equal(await sqlStateOf(inbox(ids.eve, ride)), 'VRR10');
    });

    it('notifications are not readable by clients', async () => {
      // Changelog 011 revokes table privileges; the inbox reads through list_my_notifications.
      assert.equal(
        await sqlStateOf(as(ids.cara, (tx) => tx.query('SELECT id FROM public.notifications'))),
        '42501',
      );
    });

    it('only the requester can withdraw; only the creator can decide', async () => {
      assert.equal(await sqlStateOf(withdraw(ids.bob, aliceReq)), 'VRQ10');
      assert.equal(await sqlStateOf(withdraw(ids.cara, aliceReq)), 'VRQ10');
      assert.equal(await sqlStateOf(respond(ids.alice, bobReq, true)), 'VRQ10');
      assert.equal(await sqlStateOf(respond(ids.bob, bobReq, true)), 'VRQ10');
      assert.equal(await sqlStateOf(respond(ids.dave, aliceReq, false)), 'VRQ10');
      assert.equal(await sqlStateOf(respond(ids.cara, randomUUID(), true)), 'VRQ10');
      const statuses = await db.query('SELECT status FROM public.ride_requests WHERE ride_id = $1', [ride]);
      assert.ok(statuses.rows.every((r) => r.status === 'pending'));
    });
  });

  describe('withdrawal', () => {
    it('withdraws once, keeps history, and allows a new request', async () => {
      const ride = await createRide(ids.cara);
      const first = (await request(ids.alice, ride)).request_id;
      assert.equal(await withdraw(ids.alice, first), 'cancelled');
      assert.equal(await withdraw(ids.alice, first), 'cancelled'); // retry
      assert.equal((await notifications('join_request_withdrawn', first)).length, 1);
      assert.equal((await myRequest(ids.alice, ride)).status, 'cancelled');
      assert.equal(await sqlStateOf(respond(ids.cara, first, true)), 'VRQ07');
      assert.equal(await filled(ride), 1);

      const second = await request(ids.alice, ride);
      assert.equal(second.status, 'pending');
      assert.notEqual(second.request_id, first);
      const history = await inbox(ids.cara, ride);
      assert.deepEqual(
        history.map((r) => r.status),
        ['pending', 'cancelled'],
      );
    });
  });

  describe('rejection', () => {
    it('rejects once, notifies the requester, and blocks a repeat request', async () => {
      const ride = await createRide(ids.cara);
      const req = (await request(ids.alice, ride)).request_id;
      assert.equal(await respond(ids.cara, req, false), 'rejected');
      assert.equal(await respond(ids.cara, req, false), 'rejected'); // retry
      assert.deepEqual(await notifications('join_request_rejected', req), [{ user_id: ids.alice }]);
      assert.equal(await sqlStateOf(respond(ids.cara, req, true)), 'VRQ08');
      assert.equal(await sqlStateOf(withdraw(ids.alice, req)), 'VRQ08');
      assert.equal(await sqlStateOf(request(ids.alice, ride)), 'VRQ05');
      assert.equal((await myRequest(ids.alice, ride)).status, 'rejected');
      assert.equal(await filled(ride), 1);
    });
  });

  describe('acceptance', () => {
    it('adds the rider with their route, notifies them, and is safe to retry', async () => {
      const ride = await createRide(ids.cara);
      const req = (await request(ids.alice, ride, { origin: 'Kandivali West', destination: 'NMIMS (Via Park)' }))
        .request_id;
      assert.equal(await respond(ids.cara, req, true), 'accepted');
      assert.equal(await respond(ids.cara, req, true), 'accepted'); // retry

      const members = await db.query(
        `SELECT user_id, origin, destination, status FROM public.ride_members WHERE ride_id = $1 AND user_id = $2`,
        [ride, ids.alice],
      );
      assert.deepEqual(members.rows, [
        { user_id: ids.alice, origin: 'Kandivali West', destination: 'NMIMS (Via Park)', status: 'active' },
      ]);
      assert.equal(await filled(ride), 2);
      assert.deepEqual(await notifications('join_request_accepted', req), [{ user_id: ids.alice }]);
      const payments = await db.query('SELECT count(*)::int AS n FROM public.payments');
      assert.equal(payments.rows[0].n, 0);

      assert.equal(await sqlStateOf(respond(ids.cara, req, false)), 'VRQ08');
      assert.equal(await sqlStateOf(withdraw(ids.alice, req)), 'VRQ08');
      assert.deepEqual(await request(ids.alice, ride), { request_id: req, status: 'accepted' });

      const view = await as(ids.alice, (tx) => tx.query('SELECT * FROM public.get_ride($1)', [ride]));
      assert.equal(view.rows[0].viewer_role, 'rider');
      assert.equal(view.rows[0].meeting_point, 'Outside Gate 1');
    });

    it('re-checks the requester is still in an audience community', async () => {
      const ride = await createRide(ids.cara);
      const req = (await request(ids.dave, ride)).request_id;
      await as(ids.dave, (tx) => tx.query('SELECT public.leave_community($1)', [ids.a]));
      assert.equal(await sqlStateOf(respond(ids.cara, req, true)), 'VRQ09');
      assert.equal((await myRequest(ids.dave, ride)).status, 'pending');
      assert.equal(await filled(ride), 1);
      await as(ids.dave, (tx) => tx.query('SELECT public.join_community($1)', [ids.a]));
    });

    it('re-checks the ride is still open and not departed', async () => {
      const ride = await createRide(ids.cara);
      const req = (await request(ids.alice, ride)).request_id;
      await db.query(`UPDATE public.rides SET status = 'cancelled' WHERE id = $1`, [ride]);
      assert.equal(await sqlStateOf(respond(ids.cara, req, true)), 'VRQ03');
      await db.query(
        `UPDATE public.rides SET status = 'open', departure_time = now() - interval '1 minute' WHERE id = $1`,
        [ride],
      );
      assert.equal(await sqlStateOf(respond(ids.cara, req, true)), 'VRQ03');
      assert.equal(await filled(ride), 1);
    });
  });

  describe('full ride', () => {
    it('gives the last seat once; the other request stays pending and new requests are refused', async () => {
      const ride = await createRide(ids.cara, { seats: 2 });
      const aliceReq = (await request(ids.alice, ride)).request_id;
      const bobReq = (await request(ids.bob, ride)).request_id;
      assert.equal(await filled(ride), 1); // two pending requests reserve nothing

      assert.equal(await respond(ids.cara, aliceReq, true), 'accepted');
      assert.equal(await sqlStateOf(respond(ids.cara, bobReq, true)), 'VRQ06');
      assert.equal(await filled(ride), 2);
      assert.equal((await myRequest(ids.bob, ride)).status, 'pending');
      assert.equal((await notifications('join_request_accepted', bobReq)).length, 0);
      assert.equal(await sqlStateOf(request(ids.dave, ride)), 'VRQ06');
      // The creator can still decline the waiting request.
      assert.equal(await respond(ids.cara, bobReq, false), 'rejected');
    });
  });
});
