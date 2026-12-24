// Changelog 011 (Task 10): notification fan-out and deduplication for every required event,
// no notification for refused or rolled-back changes, recipient-only inbox access, read
// state, stale links, pagination, message privacy, and ride/payment history that reconciles
// with settlement. Run with `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const task10 = changesets.filter((cs) => cs.file.endsWith('011-notifications-history.sql'));
const CLIENT_FUNCTIONS = [
  'list_my_notifications',
  'count_my_unread_notifications',
  'mark_notification_read',
  'mark_all_notifications_read',
  'list_my_rides',
  'list_my_payment_history',
  'count_my_completed_rides',
];

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  frank: '00000000-0000-4000-8000-00000000000f',
  eve: '00000000-0000-4000-8000-00000000000e', // no community, never on a ride
  a: '40000000-0000-4000-8000-00000000000a',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function seed(db) {
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.alice}'),
      ('${ids.bob}'), ('${ids.dave}'), ('${ids.frank}'), ('${ids.eve}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.alice}', 'Alice Iyer'),
      ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave Rao'), ('${ids.frank}', 'Frank Dsouza'),
      ('${ids.eve}', 'Eve');
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919777777777', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919888888888', 'alice@okicici');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active'),
      ('${ids.a}', '${ids.frank}', 'active');
  `);
}

function helpers(getDb) {
  const call = (userId, sql, params) => asCaller(getDb(), userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);

  const createRide = (creator = ids.cara, hours = 3) =>
    scalar(creator, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(hours),
      4,
      'cab',
      'equal',
      'Outside Gate 1',
      null,
      [ids.a],
      ...TEST_PINS,
    ]);
  /** Requests with a pickup that only the requester and creator may see. */
  const request = (rider, ride, key = randomUUID()) =>
    call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, ride, 'Kandivali Secret Lane', 'NMIMS', ...TEST_PINS]).then(
      (r) => r.rows[0].request_id,
    );
  const respond = (creator, requestId, accept) =>
    scalar(creator, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const accept = async (ride, rider, creator = ids.cara) => respond(creator, await request(rider, ride), true);
  const settlingRide = async (riders = [ids.alice, ids.bob], fare = 68400, hours = 3) => {
    const ride = await createRide(ids.cara, hours);
    for (const rider of riders) await accept(ride, rider);
    await scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
    await scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, fare]);
    return ride;
  };

  /** Notifications as the database owner sees them: [user, type] pairs, oldest first. */
  const all = async () =>
    (
      await getDb().query(
        'SELECT user_id, type, title, message, entity_type, entity_id FROM public.notifications ORDER BY created_at, id',
      )
    ).rows;
  const count = async () => (await getDb().query('SELECT count(*)::int AS n FROM public.notifications')).rows[0].n;
  /** Runs fn and returns the notifications it added as "user:type" strings. */
  const added = async (fn) => {
    const before = await count();
    await fn();
    const rows = await all();
    const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
    return rows
      .slice(before)
      .map((r) => `${name[r.user_id]}:${r.type}`)
      .sort();
  };
  const inbox = (userId, limit = 20, cursor = [null, null]) =>
    call(userId, 'SELECT * FROM public.list_my_notifications($1, $2, $3)', [limit, ...cursor]).then((r) => r.rows);
  const rides = (userId, scope, limit = 20, cursor = [null, null]) =>
    call(userId, 'SELECT * FROM public.list_my_rides($1, $2, $3, $4)', [scope, limit, ...cursor]).then((r) => r.rows);
  const payments = (userId, limit = 20, cursor = [null, null]) =>
    call(userId, 'SELECT * FROM public.list_my_payment_history($1, $2, $3)', [limit, ...cursor]).then((r) => r.rows);
  const paymentId = async (ride, userId) =>
    (
      await getDb().query(
        `SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
         JOIN public.ride_members m ON m.id = s.ride_member_id WHERE s.ride_id = $1 AND m.user_id = $2`,
        [ride, userId],
      )
    ).rows[0].id;

  return { call, scalar, createRide, request, respond, accept, settlingRide, all, count, added, inbox, rides, payments, paymentId };
}

describe('changelog 011 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const state = async () =>
    (
      await db.query(
        `SELECT has_table_privilege('authenticated', 'public.notifications', 'SELECT') AS can_read,
                to_regclass('public.notifications_user_created_idx') IS NOT NULL AS idx,
                (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'fare_shares_payment_due') AS trigger,
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($1)) AS functions`,
        [CLIENT_FUNCTIONS.concat(['format_inr_paise', 'notify_payment_due'])],
      )
    ).rows[0];

  it('applies, rolls back 011 (restoring privileges, dropping its index, trigger and functions), and re-applies', async () => {
    assert.deepEqual(
      task10.map((cs) => cs.id),
      ['vroam:036-notification-privileges', 'vroam:037-payment-due-notification', 'vroam:038-notification-history-functions'],
    );
    const before011 = changesets.slice(0, changesets.indexOf(task10[0]));
    await applyChangesets(db, before011);
    await applyChangesets(db, task10);
    assert.deepEqual(await state(), { can_read: false, idx: true, trigger: 1, functions: 9 });
    await rollbackChangesets(db, task10);
    assert.deepEqual(await state(), { can_read: true, idx: false, trigger: 0, functions: 0 });
    await applyChangesets(db, task10);
    assert.deepEqual(await state(), { can_read: false, idx: true, trigger: 1, functions: 9 });
  });
});

describe('changelog 011 behaviour', () => {
  let db;
  const h = helpers(() => db);
  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
  });
  after(() => db.close());

  describe('access', () => {
    it('refuses anonymous callers and direct table access', async () => {
      for (const sql of [
        'SELECT * FROM public.list_my_notifications()',
        'SELECT public.count_my_unread_notifications()',
        'SELECT public.mark_all_notifications_read()',
        `SELECT * FROM public.list_my_rides('active')`,
        'SELECT * FROM public.list_my_payment_history()',
        'SELECT public.count_my_completed_rides()',
      ]) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
      for (const sql of [
        'SELECT * FROM public.notifications',
        `UPDATE public.notifications SET read_at = now()`,
        `INSERT INTO public.notifications (user_id, type, title, message) VALUES ('${ids.alice}', 'x', 'x', 'x')`,
        'SELECT public.format_inr_paise(100)',
      ]) {
        assert.equal(await sqlStateOf(h.call(ids.alice, sql)), '42501', sql);
      }
    });
  });

  describe('fan-out and deduplication', () => {
    it('notifies the right people once for requests, decisions and withdrawals', async () => {
      const ride = await h.createRide();
      const key = randomUUID();
      let requestId;
      assert.deepEqual(await h.added(async () => (requestId = await h.request(ids.alice, ride, key))), ['cara:join_request_received']);
      assert.deepEqual(await h.added(() => h.request(ids.alice, ride, key)), [], 'retried request');
      assert.deepEqual(await h.added(() => h.respond(ids.cara, requestId, true)), ['alice:join_request_accepted']);
      assert.deepEqual(await h.added(() => h.respond(ids.cara, requestId, true)), [], 'repeated acceptance');

      const bobRequest = await h.request(ids.bob, ride);
      assert.deepEqual(
        await h.added(() => h.scalar(ids.bob, 'SELECT public.withdraw_join_request($1)', [bobRequest])),
        ['cara:join_request_withdrawn'],
      );
      assert.deepEqual(await h.added(() => h.scalar(ids.bob, 'SELECT public.withdraw_join_request($1)', [bobRequest])), []);

      const daveRequest = await h.request(ids.dave, ride);
      assert.deepEqual(await h.added(() => h.respond(ids.cara, daveRequest, false)), ['dave:join_request_rejected']);
      assert.deepEqual(await h.added(() => h.respond(ids.cara, daveRequest, false)), []);
    });

    it('notifies for leaving, removal, start and cancellation', async () => {
      const ride = await h.createRide();
      await h.accept(ride, ids.alice);
      await h.accept(ride, ids.bob);
      assert.deepEqual(await h.added(() => h.scalar(ids.bob, 'SELECT public.leave_ride($1)', [ride])), ['cara:ride_member_left']);
      assert.deepEqual(await h.added(() => h.scalar(ids.bob, 'SELECT public.leave_ride($1)', [ride])), []);
      await h.accept(ride, ids.dave);
      const daveMember = (
        await db.query(`SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2 AND status = 'active'`, [
          ride,
          ids.dave,
        ])
      ).rows[0].id;
      assert.deepEqual(
        await h.added(() => h.scalar(ids.cara, 'SELECT public.remove_ride_member($1)', [daveMember])),
        ['dave:ride_member_removed'],
      );
      await h.request(ids.frank, ride);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride])), [
        'alice:ride_started',
        'frank:join_request_closed',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride])), []);

      const other = await h.createRide();
      await h.accept(other, ids.alice);
      await h.request(ids.bob, other);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.cancel_ride($1)', [other])), [
        'alice:ride_cancelled',
        'bob:ride_cancelled',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.cancel_ride($1)', [other])), []);
    });

    it('notifies riders of the fare and the exact amount they owe, once', async () => {
      const ride = await h.createRide();
      await h.accept(ride, ids.alice);
      await h.accept(ride, ids.bob);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 50003])), [
        'alice:fare_finalized',
        'alice:payment_due',
        'bob:fare_finalized',
        'bob:payment_due',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 50003])), []);
      const due = (await h.all()).filter((n) => n.type === 'payment_due' && n.entity_id === ride);
      // ₹500.03 across three: 16668 + 16668 + 16667 paise; riders join after the creator.
      assert.deepEqual(due.map((n) => n.message).sort(), [
        'You owe Cara Shah ₹166.67 for the ride to NMIMS. Pay them directly, then report it in VROAM.',
        'You owe Cara Shah ₹166.68 for the ride to NMIMS. Pay them directly, then report it in VROAM.',
      ]);
      assert.ok(due.every((n) => n.entity_type === 'ride'));
    });

    it('notifies for payment reports, confirmations (cash received), disputes and completion', async () => {
      const ride = await h.settlingRide();
      assert.deepEqual(await h.added(() => h.scalar(ids.alice, `SELECT public.report_payment($1, 'cash')`, [ride])), [
        'cara:payment_reported',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.alice, `SELECT public.report_payment($1, 'cash')`, [ride])), []);
      const alicePayment = await h.paymentId(ride, ids.alice);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [alicePayment])), [
        'alice:payment_confirmed',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [alicePayment])), []);

      await h.scalar(ids.bob, `SELECT public.report_payment($1, 'upi')`, [ride]);
      const bobPayment = await h.paymentId(ride, ids.bob);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.dispute_payment($1)', [bobPayment])), [
        'bob:payment_disputed',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.dispute_payment($1)', [bobPayment])), []);
      await h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [bobPayment]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride])), [
        'alice:ride_completed',
        'bob:ride_completed',
      ]);
      assert.deepEqual(await h.added(() => h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride])), []);
    });

    it('writes nothing for refused or rolled-back changes', async () => {
      const full = await h.createRide();
      for (const rider of [ids.alice, ids.bob, ids.dave]) await h.accept(full, rider);
      // The ride is now full (locked): a fourth acceptance is refused and notifies no one.
      const leftover = await h.createRide();
      const frankRequest = await h.request(ids.frank, leftover);
      await db.query(`UPDATE public.ride_requests SET ride_id = $1 WHERE id = $2`, [full, frankRequest]);
      assert.deepEqual(
        await h.added(async () => assert.equal(await sqlStateOf(h.respond(ids.cara, frankRequest, true)), 'VRQ06')),
        [],
      );

      const ride = await h.createRide();
      await h.accept(ride, ids.alice);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
      // The fare is finalized inside a transaction that then fails: nothing survives.
      assert.deepEqual(
        await h.added(async () => {
          await assert.rejects(
            asCaller(db, ids.cara, async (tx) => {
              await tx.query('SELECT public.finalize_ride_fare($1, $2)', [ride, 30000]);
              throw new Error('client gave up');
            }),
            /client gave up/,
          );
        }),
        [],
      );
      assert.equal((await db.query('SELECT count(*)::int AS n FROM public.fare_shares WHERE ride_id = $1', [ride])).rows[0].n, 0);
    });

    it('never puts phone numbers, UPI IDs or a requester’s own route in a notification', async () => {
      const rows = await h.all();
      assert.ok(rows.length > 20);
      for (const row of rows) {
        const text = `${row.title} ${row.message}`;
        assert.doesNotMatch(text, /@|\+91|Kandivali/, text);
      }
    });
  });

  describe('inbox', () => {
    it('shows each user only their own notifications with ride links resolved', async () => {
      const aliceInbox = await h.inbox(ids.alice, 50);
      assert.ok(aliceInbox.length > 0);
      const owned = (await db.query('SELECT id FROM public.notifications WHERE user_id = $1', [ids.alice])).rows.map((r) => r.id);
      assert.ok(aliceInbox.every((n) => owned.includes(n.id)));
      const accepted = aliceInbox.find((n) => n.type === 'join_request_accepted');
      const request = (await db.query('SELECT ride_id FROM public.ride_requests WHERE id = $1', [accepted.entity_id])).rows[0];
      assert.equal(accepted.entity_type, 'ride_request');
      assert.equal(accepted.ride_id, request.ride_id);
      const due = aliceInbox.find((n) => n.type === 'payment_due');
      assert.equal(due.ride_id, due.entity_id);
      assert.deepEqual(await h.inbox(ids.eve), []);
    });

    it('returns no ride link when the linked row no longer exists', async () => {
      await db.query(
        `INSERT INTO public.notifications (user_id, type, title, message, entity_type, entity_id)
         VALUES ($1, 'ride_started', 'Ride started', 'Stale', 'ride', $2),
                ($1, 'join_request_accepted', 'Seat', 'Stale', 'ride_request', $2),
                ($1, 'something_new', 'Hello', 'No entity', NULL, NULL)`,
        [ids.eve, randomUUID()],
      );
      const rows = await h.inbox(ids.eve);
      assert.equal(rows.length, 3);
      assert.ok(rows.every((n) => n.ride_id === null));
    });

    it('pages newest first without gaps or repeats, and clamps the page size', async () => {
      const values = Array.from({ length: 60 }, (_, i) =>
        `('${ids.frank}', 'note', 'Note ${i}', 'Message ${i}', now() - interval '${i % 7} minutes')`,
      ).join(',');
      await db.exec(`INSERT INTO public.notifications (user_id, type, title, message, created_at) VALUES ${values}`);
      const total = (await db.query('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.frank])).rows[0].n;
      const seen = [];
      let cursor = [null, null];
      for (;;) {
        const page = await h.inbox(ids.frank, 10, cursor);
        if (page.length === 0) break;
        seen.push(...page);
        const last = page[page.length - 1];
        cursor = [last.created_at, last.id];
      }
      assert.equal(seen.length, total);
      assert.equal(new Set(seen.map((n) => n.id)).size, total);
      for (let i = 1; i < seen.length; i += 1) {
        const [a, b] = [seen[i - 1], seen[i]];
        assert.ok(a.created_at > b.created_at || (a.created_at.getTime() === b.created_at.getTime() && a.id > b.id));
      }
      assert.equal((await h.inbox(ids.frank, 500)).length, 50);
      assert.equal((await h.inbox(ids.frank, 0)).length, 1);
      assert.equal(await sqlStateOf(h.inbox(ids.frank, 10, [new Date().toISOString(), null])), 'VRH01');
    });

    it('keeps read state private to the recipient', async () => {
      const [first] = await h.inbox(ids.alice, 1);
      const unread = await h.scalar(ids.alice, 'SELECT public.count_my_unread_notifications()');
      assert.ok(unread > 0);
      assert.equal(await sqlStateOf(h.scalar(ids.bob, 'SELECT public.mark_notification_read($1)', [first.id])), 'VRN01');
      assert.equal(await sqlStateOf(h.scalar(ids.alice, 'SELECT public.mark_notification_read($1)', [randomUUID()])), 'VRN01');
      assert.equal((await db.query('SELECT read_at FROM public.notifications WHERE id = $1', [first.id])).rows[0].read_at, null);

      const readAt = await h.scalar(ids.alice, 'SELECT public.mark_notification_read($1)', [first.id]);
      assert.ok(readAt instanceof Date);
      const again = await h.scalar(ids.alice, 'SELECT public.mark_notification_read($1)', [first.id]);
      assert.equal(again.getTime(), readAt.getTime(), 'the first read time is kept');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.count_my_unread_notifications()'), unread - 1);

      const bobUnread = await h.scalar(ids.bob, 'SELECT public.count_my_unread_notifications()');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.mark_all_notifications_read()'), unread - 1);
      assert.equal(await h.scalar(ids.alice, 'SELECT public.count_my_unread_notifications()'), 0);
      assert.equal(await h.scalar(ids.alice, 'SELECT public.mark_all_notifications_read()'), 0);
      assert.equal(await h.scalar(ids.bob, 'SELECT public.count_my_unread_notifications()'), bobUnread);
    });
  });

  describe('format_inr_paise', () => {
    it('formats exact rupees with Indian grouping', async () => {
      const rows = (
        await db.query(
          `SELECT public.format_inr_paise(v) AS t FROM unnest(ARRAY[1, 100, 26805, 68400, 123456, 12345600, 999999999999]::bigint[]) v`,
        )
      ).rows.map((r) => r.t);
      assert.deepEqual(rows, ['₹0.01', '₹1', '₹268.05', '₹684', '₹1,234.56', '₹1,23,456', '₹9,99,99,99,999.99']);
    });
  });

  describe('history', () => {
    let fresh;
    const h2 = helpers(() => fresh);
    before(async () => {
      fresh = await createDatabase();
      await applyChangesets(fresh, changesets);
      await seed(fresh);
    });
    after(() => fresh.close());

    it('lists active and past rides by role and seat, with reconciled amounts', async () => {
      const open = await h2.createRide(ids.cara, 5);
      await h2.accept(open, ids.alice);
      await h2.accept(open, ids.bob);
      await h2.scalar(ids.bob, 'SELECT public.leave_ride($1)', [open]);
      const settling = await h2.settlingRide([ids.alice, ids.bob], 68400, 4);
      await h2.scalar(ids.alice, `SELECT public.report_payment($1, 'cash')`, [settling]);
      await h2.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await h2.paymentId(settling, ids.alice)]);
      // Reported but not confirmed: owed, never collected.
      await h2.scalar(ids.bob, `SELECT public.report_payment($1, 'upi')`, [settling]);
      const cancelled = await h2.createRide(ids.cara, 6);
      await h2.accept(cancelled, ids.alice);
      await h2.scalar(ids.cara, 'SELECT public.cancel_ride($1)', [cancelled]);

      const caraActive = await h2.rides(ids.cara, 'active');
      assert.deepEqual(caraActive.map((r) => r.ride_id), [open, settling]);
      const settlingRow = caraActive[1];
      const dashboard = await h2.scalar(ids.cara, 'SELECT public.get_settlement($1)', [settling]);
      assert.equal(settlingRow.role, 'creator');
      assert.equal(Number(settlingRow.fare_paise), dashboard.fare_paise);
      assert.equal(Number(settlingRow.owed_paise), dashboard.owed_paise);
      assert.equal(Number(settlingRow.collected_paise), dashboard.collected_paise);
      assert.equal(Number(settlingRow.my_share_paise), dashboard.creator_share_paise);
      assert.equal(settlingRow.payment_status, null);
      assert.equal(caraActive[0].filled_seats, 2);
      // No fare yet: no amounts at all, rather than zeros.
      assert.deepEqual(
        [caraActive[0].fare_paise, caraActive[0].owed_paise, caraActive[0].collected_paise, caraActive[0].my_share_paise],
        [null, null, null, null],
      );
      assert.deepEqual((await h2.rides(ids.cara, 'past')).map((r) => [r.ride_id, r.ride_status]), [[cancelled, 'cancelled']]);

      const aliceActive = await h2.rides(ids.alice, 'active');
      assert.deepEqual(aliceActive.map((r) => r.ride_id), [open, settling]);
      const aliceSettling = aliceActive[1];
      const alicePayment = (await h2.call(ids.alice, 'SELECT * FROM public.get_my_payment($1)', [settling])).rows[0];
      assert.equal(aliceSettling.role, 'rider');
      assert.equal(aliceSettling.creator_name, 'Cara Shah');
      assert.equal(Number(aliceSettling.my_share_paise), Number(alicePayment.amount_paise));
      assert.equal(aliceSettling.payment_status, 'confirmed');
      assert.equal(aliceSettling.owed_paise, null);
      assert.equal(aliceActive[0].payment_status, null);
      assert.deepEqual((await h2.rides(ids.alice, 'past')).map((r) => r.ride_id), [cancelled]);

      // Bob left the open ride (past, seat cancelled) and reported paying on the settling ride.
      const bobPast = await h2.rides(ids.bob, 'past');
      assert.deepEqual(bobPast.map((r) => [r.ride_id, r.ride_status, r.seat_status]), [[open, 'open', 'cancelled']]);
      assert.equal((await h2.rides(ids.bob, 'active'))[0].payment_status, 'payer_reported');

      assert.deepEqual(await h2.rides(ids.eve, 'active'), []);
      assert.deepEqual(await h2.rides(ids.dave, 'past'), []);
      assert.equal(await sqlStateOf(h2.rides(ids.alice, 'everything')), 'VRH01');
    });

    it('shows a rider who left and rejoined by their latest seat', async () => {
      const ride = await h2.createRide(ids.cara, 7);
      await h2.accept(ride, ids.dave);
      await h2.scalar(ids.dave, 'SELECT public.leave_ride($1)', [ride]);
      await h2.accept(ride, ids.dave);
      const active = await h2.rides(ids.dave, 'active');
      assert.deepEqual(active.map((r) => [r.ride_id, r.seat_status]), [[ride, 'active']]);
      assert.deepEqual((await h2.rides(ids.dave, 'past')).map((r) => r.ride_id), []);
    });

    it('pages rides by departure without gaps or repeats', async () => {
      for (let i = 0; i < 7; i += 1) await h2.createRide(ids.frank, 10 + i);
      const seen = [];
      let cursor = [null, null];
      for (;;) {
        const page = await h2.rides(ids.frank, 'active', 3, cursor);
        if (page.length === 0) break;
        seen.push(...page);
        const last = page[page.length - 1];
        cursor = [last.departure_time, last.ride_id];
      }
      assert.equal(seen.length, 7);
      assert.equal(new Set(seen.map((r) => r.ride_id)).size, 7);
      assert.ok(seen.every((r, i) => i === 0 || seen[i - 1].departure_time >= r.departure_time));
    });

    it('lists payment history for payer and creator that matches the settlement dashboard', async () => {
      const ride = await h2.settlingRide([ids.alice, ids.bob], 68400, 8);
      await h2.scalar(ids.bob, `SELECT public.report_payment($1, 'upi')`, [ride]);
      const dashboard = await h2.scalar(ids.cara, 'SELECT public.get_settlement($1)', [ride]);

      const owedToCara = (await h2.payments(ids.cara, 50)).filter((p) => p.ride_id === ride);
      assert.ok(owedToCara.every((p) => p.direction === 'owed_to_you'));
      assert.deepEqual(owedToCara.map((p) => p.counterparty_name).sort(), ['Alice Iyer', 'Bob Mehta']);
      assert.equal(owedToCara.reduce((t, p) => t + Number(p.amount_paise), 0), dashboard.owed_paise);
      for (const row of dashboard.payments) {
        const match = owedToCara.find((p) => p.fare_share_id === row.fare_share_id);
        assert.equal(Number(match.amount_paise), row.amount_paise);
        assert.equal(match.status, row.status);
      }

      const bobRows = (await h2.payments(ids.bob, 50)).filter((p) => p.ride_id === ride);
      assert.deepEqual(
        bobRows.map((p) => [p.direction, p.counterparty_name, p.status, p.method]),
        [['you_owe', 'Cara Shah', 'payer_reported', 'upi']],
      );
      assert.ok((await h2.payments(ids.bob, 50)).every((p) => p.direction === 'you_owe'));
      assert.deepEqual(await h2.payments(ids.dave), []);
      assert.deepEqual(await h2.payments(ids.eve), []);
      assert.equal(await sqlStateOf(h2.payments(ids.bob, 10, [null, randomUUID()])), 'VRH01');

      const firstPage = await h2.payments(ids.cara, 1);
      const rest = await h2.payments(ids.cara, 50, [firstPage[0].departure_time, firstPage[0].fare_share_id]);
      const everything = await h2.payments(ids.cara, 50);
      assert.deepEqual([...firstPage, ...rest].map((p) => p.fare_share_id), everything.map((p) => p.fare_share_id));
    });

    it('counts completed rides the user created or travelled on', async () => {
      const ride = await h2.settlingRide([ids.frank], 10000, 9);
      await h2.scalar(ids.frank, `SELECT public.report_payment($1, 'cash')`, [ride]);
      await h2.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await h2.paymentId(ride, ids.frank)]);
      const before = {
        cara: await h2.scalar(ids.cara, 'SELECT public.count_my_completed_rides()'),
        frank: await h2.scalar(ids.frank, 'SELECT public.count_my_completed_rides()'),
      };
      await h2.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
      assert.equal(await h2.scalar(ids.cara, 'SELECT public.count_my_completed_rides()'), before.cara + 1);
      assert.equal(await h2.scalar(ids.frank, 'SELECT public.count_my_completed_rides()'), before.frank + 1);
      assert.equal(await h2.scalar(ids.eve, 'SELECT public.count_my_completed_rides()'), 0);
      assert.deepEqual((await h2.rides(ids.frank, 'past')).map((r) => [r.ride_id, r.ride_status]), [[ride, 'completed']]);
    });
  });
});
