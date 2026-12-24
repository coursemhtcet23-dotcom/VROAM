// Changelog 015 (VROAM-16): push device registration (own phone only, takeover by the next
// account, cap), one queued push per notification per enabled phone for every notification
// type, nothing for refused or rolled-back changes, the post-commit dispatch request (pg_net
// and Vault stubbed), the service_role-only dispatcher (claim, tickets, receipts, retries,
// duplicates, unregistered phones, leases, 24-hour expiry), account deletion, and the
// apply/rollback/re-apply round trip. Run with `npm run test:db` (no Docker; see harness.mjs).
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
  SUPABASE_AUTH_SIGN_IN_TABLES,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const vroam16 = changesets.filter((cs) => cs.file.endsWith('015-push-notifications.sql'));
const SERVICE_FUNCTIONS = ['claim_push_deliveries', 'record_push_tickets', 'claim_push_receipts', 'record_push_receipts'];

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // two phones
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  frank: '00000000-0000-4000-8000-00000000000f', // no phone
  eve: '00000000-0000-4000-8000-00000000000e', // deletes her account
  a: '40000000-0000-4000-8000-00000000000a',
};
// Made-up tokens in Expo's format.
const token = (name) => `ExponentPushToken[test-${name}]`;
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

/** A database with service_role (Supabase's Edge Function role) and the auth tables. */
async function freshDatabase() {
  const db = await createDatabase();
  await db.exec(`CREATE ROLE service_role NOLOGIN; GRANT USAGE ON SCHEMA public TO service_role;`);
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, changesets);
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.alice}'),
      ('${ids.bob}'), ('${ids.dave}'), ('${ids.frank}'), ('${ids.eve}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.alice}', 'Alice Iyer'),
      ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave Rao'), ('${ids.frank}', 'Frank Dsouza'),
      ('${ids.eve}', 'Eve');
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919777777777', 'cara.shah@oksbi');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active'),
      ('${ids.a}', '${ids.frank}', 'active'), ('${ids.a}', '${ids.eve}', 'active');
  `);
  return db;
}

function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const asService = (sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE service_role');
      return (await tx.query(sql, params)).rows;
    });
  const register = (userId, name, platform = 'android') =>
    scalar(userId, 'SELECT public.register_my_push_device($1, $2)', [token(name), platform]);
  const owner = async (sql, params) => (await db.query(sql, params)).rows;

  const createRide = (creator = ids.cara) =>
    scalar(creator, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)', [
      randomUUID(), 'Borivali West', 'NMIMS', hoursFromNow(3), 4, 'cab', 'equal', 'Outside Gate 1', null, [ids.a],
      ...TEST_PINS,
    ]);
  const request = (rider, ride) =>
    call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [randomUUID(), ride, 'Kandivali Secret Lane', 'NMIMS', ...TEST_PINS]).then(
      (r) => r.rows[0].request_id,
    );
  const respond = (requestId, accept) => scalar(ids.cara, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const accept = async (ride, rider) => respond(await request(rider, ride), true);

  /** Queue rows as the owner sees them, with the recipient and the phone's token. */
  const queue = () =>
    owner(`SELECT q.*, n.user_id, n.type, d.token FROM public.push_deliveries q
           JOIN public.notifications n ON n.id = q.notification_id
           JOIN public.push_devices d ON d.id = q.device_id ORDER BY q.created_at, q.id`);
  const claim = (limit = 100) => asService('SELECT * FROM public.claim_push_deliveries($1)', [limit]);
  const tickets = (results) => asService('SELECT public.record_push_tickets($1::jsonb) AS n', [JSON.stringify(results)]);
  const claimReceipts = () => asService('SELECT * FROM public.claim_push_receipts(1000)');
  const receipts = (results) => asService('SELECT public.record_push_receipts($1::jsonb) AS n', [JSON.stringify(results)]);
  /** A notification written as the owner, as the database functions do. */
  const notify = (userId, type = 'ride_started', message = 'Your ride has started.') =>
    owner(
      `INSERT INTO public.notifications (user_id, type, title, message) VALUES ($1, $2, 'Ride update', $3) RETURNING id`,
      [userId, type, message],
    ).then((rows) => rows[0].id);

  return { call, scalar, asService, register, owner, createRide, request, respond, accept, queue, claim, tickets, claimReceipts, receipts, notify };
}

describe('changelog 015 round trip', () => {
  it('applies, rolls back (dropping both tables and every trigger), and re-applies', async () => {
    const db = await createDatabase();
    try {
      assert.deepEqual(
        vroam16.map((cs) => cs.id),
        ['vroam:046-push-devices', 'vroam:047-push-delivery-queue', 'vroam:048-push-dispatcher-functions'],
      );
      const objects = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM pg_class WHERE relname IN ('push_devices', 'push_deliveries')) AS tables,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('notifications_queue_push',
               'notifications_request_push_dispatch', 'account_deletions_remove_push_devices',
               'push_devices_drop_queue_on_owner_change', 'push_devices_set_updated_at')) AS triggers,
            (SELECT count(*)::int FROM pg_proc
               WHERE proname LIKE '%push%' AND proname NOT LIKE '%ride_chat%') AS functions`)
        ).rows[0];
      await applyChangesets(db, changesets);
      assert.deepEqual(await objects(), { tables: 2, triggers: 5, functions: 13 });
      await rollbackChangesets(db, vroam16);
      assert.deepEqual(await objects(), { tables: 0, triggers: 0, functions: 0 });
      // Notifications still work without push.
      await db.exec(`INSERT INTO auth.users (id) VALUES ('${ids.bob}');
        INSERT INTO public.profiles (id, display_name) VALUES ('${ids.bob}', 'Bob');
        INSERT INTO public.notifications (user_id, type, title, message) VALUES ('${ids.bob}', 'ride_started', 't', 'm');`);
      await applyChangesets(db, vroam16);
      assert.deepEqual(await objects(), { tables: 2, triggers: 5, functions: 13 });
    } finally {
      await db.close();
    }
  });
});

describe('push notifications (changelog 015)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());
  beforeEach(async () => {
    await db.exec('DELETE FROM public.push_deliveries; DELETE FROM public.push_devices;');
  });

  describe('device registration', () => {
    it('registers the caller’s phone, and nobody can read tokens or queue rows directly', async () => {
      assert.equal(await h.register(ids.alice, 'alice-1'), true);
      assert.equal(await h.register(ids.alice, 'alice-1'), true, 'registering again is idempotent');
      assert.equal(await h.register(ids.alice, 'alice-2'), true, 'several phones per user');
      const rows = await h.owner('SELECT user_id, token, platform, enabled FROM public.push_devices ORDER BY token');
      assert.deepEqual(rows, [
        { user_id: ids.alice, token: token('alice-1'), platform: 'android', enabled: true },
        { user_id: ids.alice, token: token('alice-2'), platform: 'android', enabled: true },
      ]);
      for (const userId of [ids.alice, ids.bob]) {
        for (const table of ['push_devices', 'push_deliveries']) {
          assert.equal(await sqlStateOf(h.call(userId, `SELECT * FROM public.${table}`)), '42501', table);
          assert.equal(
            await sqlStateOf(h.call(userId, `DELETE FROM public.${table}`)),
            '42501',
            `${table} can't be written directly`,
          );
        }
      }
    });

    it('refuses invalid tokens and platforms, signed-out callers, and the signed-out role', async () => {
      for (const [value, platform] of [
        ['not-a-token', 'android'],
        ['ExponentPushToken[]', 'android'],
        ['ExponentPushToken[has space]', 'android'],
        [token('ok'), 'ios'],
        [null, 'android'],
      ]) {
        assert.equal(
          await sqlStateOf(h.call(ids.alice, 'SELECT public.register_my_push_device($1, $2)', [value, platform])),
          'VRT01',
          `${value} ${platform}`,
        );
      }
      assert.equal(
        await sqlStateOf(
          db.transaction(async (tx) => {
            await tx.exec('SET LOCAL ROLE authenticated');
            await tx.query('SELECT public.register_my_push_device($1, $2)', [token('x'), 'android']);
          }),
        ),
        '28000',
      );
      for (const sql of [
        `SELECT public.register_my_push_device('${token('x')}', 'android')`,
        `SELECT public.set_my_push_enabled('${token('x')}', false)`,
        `SELECT public.unregister_my_push_device('${token('x')}')`,
      ]) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
    });

    it('moves a phone to the next account signed in on it, dropping the previous account’s queue', async () => {
      await h.register(ids.alice, 'shared');
      await h.notify(ids.alice);
      assert.equal((await h.queue()).length, 1);
      assert.equal(await h.register(ids.bob, 'shared'), true);
      assert.deepEqual(await h.owner('SELECT user_id FROM public.push_devices'), [{ user_id: ids.bob }]);
      assert.deepEqual(await h.queue(), [], 'Alice’s queued push never reaches Bob');
      await h.notify(ids.alice);
      assert.deepEqual(await h.queue(), [], 'Alice no longer gets pushes on this phone');
      await h.notify(ids.bob);
      assert.deepEqual((await h.queue()).map((q) => q.user_id), [ids.bob]);
    });

    it('lets users switch only their own phone on or off, and unregister only their own phone', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.notify(ids.alice);
      assert.equal(await sqlStateOf(h.call(ids.bob, `SELECT public.set_my_push_enabled($1, false)`, [token('alice-1')])), 'VRT02');
      assert.equal(await h.scalar(ids.bob, 'SELECT public.unregister_my_push_device($1)', [token('alice-1')]), false);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.push_devices'))[0].n, 1);

      assert.equal(await h.scalar(ids.alice, 'SELECT public.set_my_push_enabled($1, false)', [token('alice-1')]), false);
      assert.deepEqual(await h.queue(), [], 'switching off drops queued pushes');
      await h.notify(ids.alice);
      assert.deepEqual(await h.queue(), [], 'nothing is queued while off');
      assert.equal(await h.register(ids.alice, 'alice-1'), false, 'registering again keeps it off');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.set_my_push_enabled($1, true)', [token('alice-1')]), true);
      await h.notify(ids.alice);
      assert.equal((await h.queue()).length, 1);

      assert.equal(await h.scalar(ids.alice, 'SELECT public.unregister_my_push_device($1)', [token('alice-1')]), true);
      assert.deepEqual(await h.owner('SELECT * FROM public.push_devices'), []);
      assert.deepEqual(await h.queue(), [], 'sign-out removes the phone and its queue');
    });

    it('keeps at most 10 phones per user, dropping the least recently registered', async () => {
      for (let i = 0; i < 12; i += 1) {
        await h.register(ids.dave, `dave-${i}`);
        await db.query(`UPDATE public.push_devices SET last_registered_at = now() - make_interval(mins => $1) WHERE token = $2`, [
          100 - i,
          token(`dave-${i}`),
        ]);
      }
      await h.register(ids.dave, 'dave-12');
      const tokens = (await h.owner('SELECT token FROM public.push_devices ORDER BY token')).map((r) => r.token);
      assert.equal(tokens.length, 10);
      assert.ok(!tokens.includes(token('dave-0')) && !tokens.includes(token('dave-1')) && !tokens.includes(token('dave-2')));
    });
  });

  describe('queueing', () => {
    it('queues one push per notification for each enabled phone of the recipient, for every notification type', async () => {
      await h.register(ids.cara, 'cara');
      await h.register(ids.alice, 'alice-1');
      await h.register(ids.alice, 'alice-2');
      await h.register(ids.bob, 'bob');
      await h.register(ids.dave, 'dave');
      const before = (await h.owner('SELECT count(*)::int AS n FROM public.notifications'))[0].n;

      // Requests, accept, decline and withdraw; leave and remove; start; fare; payments; end.
      const ride = await h.createRide();
      await h.accept(ride, ids.alice);
      await h.accept(ride, ids.bob);
      await h.respond(await h.request(ids.dave, ride), false);
      const frankRequest = await h.request(ids.frank, ride);
      await h.call(ids.frank, 'SELECT public.withdraw_join_request($1)', [frankRequest]);
      await h.accept(ride, ids.frank);
      await h.scalar(ids.frank, 'SELECT public.leave_ride($1)', [ride]);
      await h.accept(ride, ids.eve);
      const eveMember = (await h.owner(`SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2`, [ride, ids.eve]))[0].id;
      await h.scalar(ids.cara, 'SELECT public.remove_ride_member($1)', [eveMember]);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
      await h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 68405]);
      await h.scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'cash']);
      await h.scalar(ids.bob, 'SELECT public.report_payment($1, $2)', [ride, 'cash']);
      const payment = async (userId) =>
        (
          await h.owner(
            `SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
             JOIN public.ride_members m ON m.id = s.ride_member_id WHERE s.ride_id = $1 AND m.user_id = $2`,
            [ride, userId],
          )
        )[0].id;
      await h.scalar(ids.cara, 'SELECT public.dispute_payment($1)', [await payment(ids.bob)]);
      await h.scalar(ids.bob, 'SELECT public.report_payment($1, $2)', [ride, 'cash']);
      await h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await payment(ids.alice)]);
      await h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await payment(ids.bob)]);
      await h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
      const cancelled = await h.createRide();
      await h.accept(cancelled, ids.alice);
      await h.scalar(ids.cara, 'SELECT public.cancel_ride($1)', [cancelled]);
      // A community decision (Task 11) is just another notification row.
      await h.notify(ids.bob, 'membership_approved', 'You’re now a member of Alpha.');

      const notifications = await h.owner(
        'SELECT id, user_id, type, title, message FROM public.notifications ORDER BY created_at, id OFFSET $1',
        [before],
      );
      const types = new Set(notifications.map((n) => n.type));
      for (const type of [
        'join_request_received', 'join_request_accepted', 'join_request_rejected', 'join_request_withdrawn',
        'ride_member_left', 'ride_member_removed', 'ride_started', 'fare_finalized', 'payment_due',
        'payment_reported', 'payment_disputed', 'payment_confirmed', 'ride_completed', 'ride_cancelled',
        'membership_approved',
      ]) {
        assert.ok(types.has(type), type);
      }
      const phones = { [ids.cara]: 1, [ids.alice]: 2, [ids.bob]: 1, [ids.dave]: 1, [ids.frank]: 0, [ids.eve]: 0 };
      const queue = await h.queue();
      for (const n of notifications) {
        const rows = queue.filter((q) => q.notification_id === n.id);
        assert.equal(rows.length, phones[n.user_id], `${n.type} for ${n.user_id}`);
        for (const row of rows) assert.equal(row.user_id, n.user_id, 'only the recipient’s phones');
        assert.equal(new Set(rows.map((r) => r.device_id)).size, rows.length, 'one per phone');
      }

      // What is sent is the inbox text, exactly, with the ride to open.
      const claimed = await h.claim(100);
      assert.equal(claimed.length, Math.min(queue.length, 100));
      for (const row of claimed) {
        const n = notifications.find((x) => x.id === row.notification_id);
        assert.equal(row.title, n.title);
        assert.equal(row.body, n.message);
        assert.equal(row.notification_type, n.type);
        assert.doesNotMatch(row.body, /\+91|9777777777|cara\.shah@oksbi|Secret Lane/);
      }
      const due = claimed.find((row) => row.notification_type === 'payment_due');
      assert.match(due.body, /₹/, 'the exact amount is in the push');
      assert.equal(due.ride_id, ride);
    });

    it('queues nothing for a refused or rolled-back change', async () => {
      await h.register(ids.cara, 'cara');
      await h.register(ids.alice, 'alice-1');
      const ride = await h.createRide();
      const requestId = await h.request(ids.alice, ride);
      await db.exec('DELETE FROM public.push_deliveries');
      // Refused: only the creator may respond.
      assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.respond_to_join_request($1, true)', [requestId])), 'VRQ10');
      assert.deepEqual(await h.queue(), []);
      // Rolled back after the notification was written.
      await assert.rejects(
        asCaller(db, ids.cara, async (tx) => {
          await tx.query('SELECT public.respond_to_join_request($1, true)', [requestId]);
          throw new Error('roll back');
        }),
      );
      assert.deepEqual(await h.queue(), []);
      assert.equal((await h.owner(`SELECT status FROM public.ride_requests WHERE id = $1`, [requestId]))[0].status, 'pending');
    });
  });

  describe('dispatch request after commit (pg_net and Vault stubbed)', () => {
    before(async () => {
      // Stand-ins for Supabase's pg_net and Vault. pg_net queues requests in a table and starts
      // them after commit; the stub records them in a table too, so a rollback discards them.
      await db.exec(`
        CREATE SCHEMA net;
        CREATE TABLE net.requests (id bigserial PRIMARY KEY, url text, body jsonb, headers jsonb, timeout integer);
        CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
            headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 2000) RETURNS bigint
        LANGUAGE plpgsql AS $$
        DECLARE v bigint;
        BEGIN
          IF url LIKE '%fail%' THEN RAISE EXCEPTION 'pg_net is unavailable'; END IF;
          INSERT INTO net.requests (url, body, headers, timeout) VALUES (url, body, headers, timeout_milliseconds) RETURNING id INTO v;
          RETURN v;
        END $$;
        CREATE SCHEMA vault;
        CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
      `);
    });
    after(async () => {
      await db.exec('DROP SCHEMA net CASCADE; DROP SCHEMA vault CASCADE;');
    });
    const requests = () => h.owner('SELECT url, body, headers, timeout FROM net.requests ORDER BY id');
    beforeEach(async () => {
      await db.exec('DELETE FROM net.requests; DELETE FROM vault.decrypted_secrets;');
    });

    it('does nothing until both Vault secrets exist', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.notify(ids.alice);
      assert.deepEqual(await requests(), []);
      assert.equal((await h.queue()).length, 1, 'the push waits in the queue for the next run');
    });

    it('requests one dispatch per statement, with the dedicated key and no message content', async () => {
      await db.exec(`INSERT INTO vault.decrypted_secrets VALUES
        ('push_dispatch_url', 'https://example.invalid/functions/v1/push-dispatch'),
        ('push_dispatch_key', 'test-placeholder-key')`);
      await h.register(ids.cara, 'cara');
      await h.register(ids.alice, 'alice-1');
      await h.register(ids.bob, 'bob');
      const ride = await h.createRide();
      await h.accept(ride, ids.alice);
      await h.accept(ride, ids.bob);
      await db.exec('DELETE FROM net.requests');
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]); // notifies two riders
      const sent = await requests();
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0], {
        url: 'https://example.invalid/functions/v1/push-dispatch',
        body: { reason: 'new' },
        headers: { 'Content-Type': 'application/json', apikey: 'test-placeholder-key' },
        timeout: 5000,
      });

      // No phone registered for the recipient: no request.
      await db.exec('DELETE FROM net.requests');
      await h.notify(ids.frank);
      assert.deepEqual(await requests(), []);

      // A rolled-back change takes its request with it.
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.query(`INSERT INTO public.notifications (user_id, type, title, message) VALUES ($1, 'ride_started', 't', 'm')`, [
            ids.alice,
          ]);
          throw new Error('roll back');
        }),
      );
      assert.deepEqual(await requests(), []);

      // The minute sweep makes the same request with reason "sweep".
      await db.query(`SELECT public.request_push_dispatch('sweep')`);
      assert.deepEqual((await requests()).map((r) => r.body), [{ reason: 'sweep' }]);
    });

    it('never blocks or undoes the action when the dispatch request fails', async () => {
      await db.exec(`INSERT INTO vault.decrypted_secrets VALUES
        ('push_dispatch_url', 'https://example.invalid/fail'), ('push_dispatch_key', 'test-placeholder-key')`);
      await h.register(ids.cara, 'cara');
      const ride = await h.createRide();
      const requestId = await h.request(ids.alice, ride);
      assert.equal((await h.owner(`SELECT status FROM public.ride_requests WHERE id = $1`, [requestId]))[0].status, 'pending');
      assert.equal((await h.queue()).length, 1, 'the push is still queued for the sweep');
    });
  });

  describe('dispatcher (service_role only)', () => {
    it('can be called only by service_role', async () => {
      for (const fn of SERVICE_FUNCTIONS) {
        const arg = fn.startsWith('record') ? `'[]'::jsonb` : '1';
        for (const userId of [ids.alice, null]) {
          assert.equal(await sqlStateOf(h.call(userId, `SELECT public.${fn}(${arg})`)), '42501', `${fn} as ${userId}`);
        }
        await h.asService(`SELECT public.${fn}(${arg})`);
      }
      for (const internal of ['apply_push_outcome(NULL, NULL, NULL, NULL, NULL)', `request_push_dispatch('new')`]) {
        assert.equal(await sqlStateOf(h.asService(`SELECT public.${internal}`)), '42501', internal);
        assert.equal(await sqlStateOf(h.call(ids.alice, `SELECT public.${internal}`)), '42501', internal);
      }
    });

    it('sends each queued push once, then deletes it when the receipt says delivered', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.notify(ids.alice);
      const [row] = await h.claim();
      assert.equal(row.token, token('alice-1'));
      assert.deepEqual(await h.claim(), [], 'a claimed row is not handed out again');
      await h.tickets([{ delivery_id: row.delivery_id, outcome: 'ok', ticket_id: 'ticket-1' }]);
      await h.tickets([{ delivery_id: row.delivery_id, outcome: 'retry', error: 'MessageRateExceeded' }]);
      const [sent] = await h.queue();
      assert.deepEqual([sent.status, sent.ticket_id, sent.attempts], ['sent', 'ticket-1', 1], 'a replayed result is ignored');
      assert.deepEqual(await h.claim(), [], 'sent rows are never sent again');

      assert.deepEqual(await h.claimReceipts(), [], 'receipts are checked 15 minutes after sending');
      await db.exec(`UPDATE public.push_deliveries SET sent_at = now() - interval '16 minutes'`);
      const due = await h.claimReceipts();
      assert.deepEqual(due, [{ delivery_id: row.delivery_id, ticket_id: 'ticket-1' }]);
      assert.deepEqual(await h.claimReceipts(), [], 'leased while being checked');
      await h.receipts([{ delivery_id: row.delivery_id, outcome: 'pending' }]);
      assert.equal((await h.claimReceipts()).length, 1, 'a receipt that isn’t ready is checked again');
      await h.receipts([{ delivery_id: row.delivery_id, outcome: 'delivered' }]);
      assert.deepEqual(await h.queue(), [], 'finished rows are deleted at once');
    });

    it('retries temporary failures with backoff, up to 5 attempts', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.notify(ids.alice);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const [row] = await h.claim();
        assert.ok(row, `attempt ${attempt}`);
        await h.tickets([{ delivery_id: row.delivery_id, outcome: 'retry', error: 'MessageRateExceeded' }]);
        const queued = await h.queue();
        if (attempt < 5) {
          assert.equal(queued[0].status, 'queued');
          assert.equal(queued[0].attempts, attempt);
          assert.equal(queued[0].last_error, 'MessageRateExceeded');
          assert.ok(queued[0].next_attempt_at > new Date(), 'waits before the next try');
          assert.deepEqual(await h.claim(), [], 'not before it is due');
          await db.exec(`UPDATE public.push_deliveries SET next_attempt_at = now() - interval '1 second'`);
        } else {
          assert.deepEqual(queued, [], 'given up after 5 attempts');
        }
      }
      // A receipt error that means "not delivered" sends it again, within the same limit.
      await h.notify(ids.alice);
      const [row] = await h.claim();
      await h.tickets([{ delivery_id: row.delivery_id, outcome: 'ok', ticket_id: 'ticket-2' }]);
      await db.exec(`UPDATE public.push_deliveries SET sent_at = now() - interval '16 minutes'`);
      await h.claimReceipts();
      await h.receipts([{ delivery_id: row.delivery_id, outcome: 'retry', error: 'MessageRateExceeded' }]);
      const [again] = await h.queue();
      assert.deepEqual([again.status, again.ticket_id, again.attempts], ['queued', null, 1]);
      // Errors are stored only as an Expo error code.
      await db.exec(`UPDATE public.push_deliveries SET next_attempt_at = now() - interval '1 second'`);
      const [third] = await h.claim();
      await h.tickets([{ delivery_id: third.delivery_id, outcome: 'retry', error: 'Bad token ExponentPushToken[x]' }]);
      assert.equal((await h.queue())[0].last_error, null);
    });

    it('stops using a phone Expo reports as not registered', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.register(ids.alice, 'alice-2');
      await h.notify(ids.alice);
      await h.notify(ids.alice);
      const claimed = await h.claim(1);
      await h.tickets([{ delivery_id: claimed[0].delivery_id, outcome: 'device_not_registered', error: 'DeviceNotRegistered' }]);
      const dead = claimed[0].token;
      const devices = await h.owner('SELECT token, enabled, disabled_reason FROM public.push_devices ORDER BY token');
      assert.deepEqual(devices.find((d) => d.token === dead), { token: dead, enabled: false, disabled_reason: 'not_registered' });
      assert.ok((await h.queue()).every((q) => q.token !== dead), 'its other queued pushes are dropped');
      await h.notify(ids.alice);
      assert.ok((await h.queue()).every((q) => q.token !== dead), 'nothing new is queued for it');
      // The app registering the token again switches it back on.
      const name = dead.slice('ExponentPushToken[test-'.length, -1);
      assert.equal(await h.register(ids.alice, name), true);
    });

    it('never resends a push whose result was lost, and drops failed and expired rows', async () => {
      await h.register(ids.alice, 'alice-1');
      await h.notify(ids.alice);
      await h.claim();
      await db.exec(`UPDATE public.push_deliveries SET lease_until = now() - interval '1 second'`);
      assert.deepEqual(await h.claim(), [], 'a lost run’s row is deleted, not resent');
      assert.deepEqual(await h.queue(), []);

      await h.notify(ids.alice);
      const [row] = await h.claim();
      await h.tickets([{ delivery_id: row.delivery_id, outcome: 'failed', error: 'MessageTooBig' }]);
      assert.deepEqual(await h.queue(), [], 'failed for good: deleted');

      await h.notify(ids.alice);
      await db.exec(`UPDATE public.push_deliveries SET created_at = now() - interval '25 hours'`);
      assert.deepEqual(await h.claim(), [], 'older than 24 hours: deleted');
      await h.notify(ids.alice);
      const [last] = await h.claim();
      await h.tickets([{ delivery_id: last.delivery_id, outcome: 'ok', ticket_id: 'ticket-3' }]);
      await db.exec(`UPDATE public.push_deliveries SET sent_at = now() - interval '25 hours'`);
      assert.deepEqual(await h.claimReceipts(), []);
      assert.deepEqual(await h.queue(), [], 'no receipt after 24 hours: deleted');
    });
  });

  describe('account deletion', () => {
    it('removes the deleted user’s phones and queued pushes', async () => {
      await h.register(ids.eve, 'eve-1');
      await h.register(ids.eve, 'eve-2');
      await h.register(ids.bob, 'bob');
      await h.notify(ids.eve);
      await h.notify(ids.bob);
      assert.equal(await h.scalar(ids.eve, 'SELECT public.delete_my_account()'), 'deleted');
      assert.deepEqual(
        (await h.owner('SELECT user_id FROM public.push_devices')).map((r) => r.user_id),
        [ids.bob],
      );
      assert.deepEqual((await h.queue()).map((q) => q.user_id), [ids.bob]);
      assert.equal(await sqlStateOf(h.register(ids.eve, 'eve-3')), 'VRD05');
    });
  });
});
