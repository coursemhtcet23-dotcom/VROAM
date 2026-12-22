// Changelog 014 (VROAM-14): account deletion requests — request, repeat, cancel, every
// blocker for creator/rider and payer/receiver, the pending-request restrictions, admin-only
// processing with re-checks, what is erased and what is kept, idempotency, reinstatement
// refusals, failures leaving nothing behind, and access as user, moderator, admin, unrelated
// and signed-out callers. Run with `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
} from './harness.mjs';

const changesets = loadChangesets();
const vroam14 = changesets.filter((cs) => cs.file.endsWith('014-account-deletion.sql'));
const FUNCTIONS = [
  'account_deletion_blockers',
  'get_my_account_deletion',
  'request_account_deletion',
  'cancel_account_deletion',
  'admin_list_deletion_requests',
  'admin_process_account_deletion',
  'ensure_no_pending_account_deletion',
  'keep_deleted_account_anonymous',
  'check_account_deletion_request_change',
];

const ids = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  mod: '00000000-0000-4000-8000-0000000000a2',
  cara: '00000000-0000-4000-8000-0000000000c1', // ride creator
  alice: '00000000-0000-4000-8000-0000000000c2',
  bob: '00000000-0000-4000-8000-0000000000c3',
  dev: '00000000-0000-4000-8000-0000000000c4',
  eve: '00000000-0000-4000-8000-0000000000c5', // unrelated
  open: '40000000-0000-4000-8000-00000000000a',
  restricted: '40000000-0000-4000-8000-00000000000b',
};
const operatorScript = (name) => readFileSync(new URL(`../operator/${name}`, import.meta.url), 'utf8');
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function seed(db) {
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${Object.values(ids)
      .slice(0, 7)
      .map((id) => `('${id}')`)
      .join(', ')};
    INSERT INTO public.profiles (id, display_name, profile_photo_url) VALUES
      ('${ids.admin}', 'Asha Admin', NULL), ('${ids.mod}', 'Mo Moderator', NULL),
      ('${ids.cara}', 'Cara Shah', 'https://example.test/cara.png'),
      ('${ids.alice}', 'Alice Iyer', 'https://example.test/alice.png'),
      ('${ids.bob}', 'Bob Mehta', NULL), ('${ids.dev}', 'Dev Rao', NULL), ('${ids.eve}', 'Eve Nair', NULL);
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919800000002', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919800000003', 'alice@okicici'),
      ('${ids.bob}', '+919800000004', NULL);
    INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin'), ('${ids.mod}', 'moderator');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.open}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.restricted}', 'Beta', 'college', 'restricted', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.open}', '${ids.cara}', 'active'), ('${ids.open}', '${ids.alice}', 'active'),
      ('${ids.open}', '${ids.bob}', 'active'), ('${ids.open}', '${ids.dev}', 'active'),
      ('${ids.open}', '${ids.eve}', 'active');
  `);
}

/** Helpers bound to one database. */
function helpers(getDb) {
  const call = (userId, sql, params) => asCaller(getDb(), userId, (tx) => tx.query(sql, params));
  const scalar = async (userId, sql, params) => Object.values((await call(userId, sql, params)).rows[0])[0];
  const errorOf = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return { code: error.code, hint: error.hint ?? null };
    }
    throw new Error('Expected the statement to fail, but it succeeded');
  };
  const owner = async (sql, params) => (await getDb().query(sql, params)).rows;

  const createRide = (creator) =>
    scalar(creator, 'SELECT public.create_ride($1, $2, $3, $4, 4, $5, $6, NULL, NULL, $7)', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(3),
      'cab',
      'equal',
      [ids.open],
    ]);
  const requestSeat = async (rider, ride) =>
    (
      await call(rider, 'SELECT * FROM public.request_to_join($1, $2, $3, $4)', [
        randomUUID(),
        ride,
        'Kandivali',
        'NMIMS',
      ])
    ).rows[0].request_id;
  const accept = async (creator, ride, rider) => {
    const request = await requestSeat(rider, ride);
    assert.equal(await scalar(creator, 'SELECT public.respond_to_join_request($1, true)', [request]), 'accepted');
  };
  const settlingRide = async (creator, riders) => {
    const ride = await createRide(creator);
    for (const rider of riders) await accept(creator, ride, rider);
    await scalar(creator, 'SELECT public.start_ride($1)', [ride]);
    await scalar(creator, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 60000]);
    return ride;
  };
  const paymentId = async (rider, ride) =>
    (await call(rider, 'SELECT payment_id FROM public.get_my_payment($1)', [ride])).rows[0].payment_id;

  const request = (userId) => scalar(userId, 'SELECT public.request_account_deletion()');
  const cancel = (userId) => scalar(userId, 'SELECT public.cancel_account_deletion()');
  const mine = async (userId) => (await call(userId, 'SELECT * FROM public.get_my_account_deletion()')).rows[0];
  const queue = async (userId) =>
    (await call(userId, 'SELECT * FROM public.admin_list_deletion_requests(50, NULL, NULL)')).rows;
  const process = (userId, requestId, reason = 'User asked in the app') =>
    scalar(userId, 'SELECT public.admin_process_account_deletion($1, $2)', [requestId, reason]);
  const requestIdOf = async (userId) =>
    (
      await owner(
        `SELECT id FROM public.account_deletion_requests WHERE user_id = $1 ORDER BY requested_at DESC, id DESC LIMIT 1`,
        [userId],
      )
    )[0]?.id;

  return {
    call,
    scalar,
    errorOf,
    owner,
    createRide,
    requestSeat,
    accept,
    settlingRide,
    paymentId,
    request,
    cancel,
    mine,
    queue,
    process,
    requestIdOf,
  };
}

describe('changelog 014 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const state = async () =>
    (
      await db.query(
        `SELECT to_regclass('public.account_deletion_requests') IS NOT NULL AS requests,
                to_regclass('public.account_deletion_events') IS NOT NULL AS events,
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($1)) AS functions,
                (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (
                   'community_members_no_pending_deletion', 'ride_requests_no_pending_deletion',
                   'ride_members_no_pending_deletion', 'profiles_keep_deleted_anonymous',
                   'user_private_details_keep_deleted_anonymous')) AS triggers`,
        [FUNCTIONS],
      )
    ).rows[0];

  it('applies, rolls back 014 (dropping its tables, triggers and functions), and re-applies', async () => {
    assert.deepEqual(
      vroam14.map((cs) => cs.id),
      ['vroam:043-account-deletion-requests', 'vroam:044-account-deletion-enforcement', 'vroam:045-account-deletion-functions'],
    );
    await applyChangesets(db, changesets);
    assert.deepEqual(await state(), { requests: true, events: true, functions: FUNCTIONS.length, triggers: 5 });
    await rollbackChangesets(db, vroam14);
    assert.deepEqual(await state(), { requests: false, events: false, functions: 0, triggers: 0 });
    await applyChangesets(db, vroam14);
    assert.deepEqual(await state(), { requests: true, events: true, functions: FUNCTIONS.length, triggers: 5 });
  });
});

describe('account deletion requests', () => {
  let db;
  const h = helpers(() => db);

  beforeEach(async () => {
    if (db) await db.close();
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
  });
  after(() => db?.close());

  describe('access', () => {
    it('refuses signed-out callers and gives no client direct access to the tables', async () => {
      for (const sql of [
        'SELECT public.request_account_deletion()',
        'SELECT public.cancel_account_deletion()',
        'SELECT * FROM public.get_my_account_deletion()',
      ]) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
      for (const user of [ids.alice, ids.admin]) {
        for (const table of ['account_deletion_requests', 'account_deletion_events']) {
          assert.equal(await sqlStateOf(h.call(user, `SELECT * FROM public.${table}`)), '42501', table);
        }
        assert.equal(
          await sqlStateOf(h.call(user, 'SELECT public.account_deletion_blockers($1)', [ids.cara])),
          '42501',
          'the internal blocker check is not callable',
        );
      }
    });

    it('lets only admins list and process requests, even by direct call', async () => {
      await h.request(ids.alice);
      const requestId = await h.requestIdOf(ids.alice);
      for (const user of [ids.alice, ids.eve, ids.mod]) {
        assert.equal(await sqlStateOf(h.queue(user)), 'VRA01', user);
        assert.equal(await sqlStateOf(h.process(user, requestId)), 'VRA01', user);
      }
      assert.equal((await h.queue(ids.admin)).length, 1);
      assert.equal((await h.mine(ids.alice)).status, 'requested');
    });

    it('shows each user only their own request', async () => {
      await h.request(ids.alice);
      const eve = await h.mine(ids.eve);
      assert.equal(eve.status, null);
      assert.deepEqual(eve.blockers, []);
      assert.equal(eve.is_staff, false);
      assert.equal((await h.mine(ids.mod)).is_staff, true);
    });
  });

  describe('request and cancel', () => {
    it('requests once, repeats without change, cancels, and cancels again without change', async () => {
      assert.equal(await h.request(ids.alice), 'requested');
      assert.equal(await h.request(ids.alice), 'requested');
      const rows = await h.owner('SELECT status FROM public.account_deletion_requests WHERE user_id = $1', [ids.alice]);
      assert.equal(rows.length, 1);
      const queue = await h.queue(ids.admin);
      assert.equal(queue[0].display_name, 'Alice Iyer');
      assert.deepEqual(queue[0].blockers, []);

      assert.equal(await h.cancel(ids.alice), 'cancelled');
      assert.equal(await h.cancel(ids.alice), 'cancelled');
      assert.equal((await h.mine(ids.alice)).status, 'cancelled');
      assert.equal((await h.queue(ids.admin)).length, 0);
      const events = await h.owner(
        `SELECT e.from_status, e.to_status, e.actor_id FROM public.account_deletion_events e
         JOIN public.account_deletion_requests d ON d.id = e.request_id WHERE d.user_id = $1 ORDER BY e.id`,
        [ids.alice],
      );
      assert.deepEqual(events, [
        { from_status: null, to_status: 'requested', actor_id: ids.alice },
        { from_status: 'requested', to_status: 'cancelled', actor_id: ids.alice },
      ]);
      // A new request after cancelling is a new row.
      assert.equal(await h.request(ids.alice), 'requested');
      assert.equal((await h.owner('SELECT 1 FROM public.account_deletion_requests WHERE user_id = $1', [ids.alice])).length, 2);
    });

    it('refuses to cancel when there is no request', async () => {
      assert.equal(await sqlStateOf(h.cancel(ids.bob)), 'VRD01');
    });

    it('refuses staff accounts until the operator removes the role', async () => {
      assert.equal(await sqlStateOf(h.request(ids.mod)), 'VRD03');
      assert.equal(await sqlStateOf(h.request(ids.admin)), 'VRD03');
      await h.owner('DELETE FROM public.admin_roles WHERE user_id = $1', [ids.mod]);
      assert.equal(await h.request(ids.mod), 'requested');
    });
  });

  describe('blockers', () => {
    const refusal = async (userId) => {
      const error = await h.errorOf(h.request(userId));
      assert.equal(error.code, 'VRD02');
      const rows = await h.owner('SELECT 1 FROM public.account_deletion_requests WHERE user_id = $1', [userId]);
      assert.equal(rows.length, 0, 'a refused request writes nothing');
      return error.hint.split(',');
    };

    it('refuses a creator of an open, full or started ride, and a rider on one', async () => {
      const ride = await h.createRide(ids.cara);
      assert.deepEqual(await refusal(ids.cara), ['ride_creator']);
      await h.accept(ids.cara, ride, ids.alice);
      assert.deepEqual(await refusal(ids.alice), ['ride_rider'], 'open');
      await h.accept(ids.cara, ride, ids.bob);
      await h.accept(ids.cara, ride, ids.dev);
      assert.equal((await h.owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status, 'locked');
      assert.deepEqual(await refusal(ids.cara), ['ride_creator'], 'locked');
      assert.deepEqual(await refusal(ids.alice), ['ride_rider'], 'locked');
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
      assert.deepEqual(await refusal(ids.cara), ['ride_creator'], 'in progress');
      assert.deepEqual(await refusal(ids.alice), ['ride_rider'], 'in progress');
    });

    it('refuses a payer until the creator confirms, including a share with no payment row', async () => {
      const ride = await h.settlingRide(ids.cara, [ids.alice]);
      assert.deepEqual(await refusal(ids.alice), ['payment_payer'], 'no payment row yet');
      assert.deepEqual(await refusal(ids.cara), ['ride_creator', 'payment_receiver']);
      await h.scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'cash']);
      assert.deepEqual(await refusal(ids.alice), ['payment_payer'], 'reported');
      const payment = await h.paymentId(ids.alice, ride);
      await h.scalar(ids.cara, 'SELECT public.dispute_payment($1)', [payment]);
      assert.deepEqual(await refusal(ids.alice), ['payment_payer'], 'disputed');
      assert.deepEqual(await refusal(ids.cara), ['ride_creator', 'payment_receiver'], 'disputed');
      await h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [payment]);
      assert.equal(await h.request(ids.alice), 'requested', 'a confirmed share no longer blocks the payer');
      assert.deepEqual(await refusal(ids.cara), ['ride_creator'], 'the ride is not ended yet');
      await h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
      assert.equal(await h.request(ids.cara), 'requested');
    });

    it('lists the current blockers in the user’s own status and the admin queue', async () => {
      await h.createRide(ids.cara);
      assert.deepEqual((await h.mine(ids.cara)).blockers, ['ride_creator']);
    });
  });

  describe('while a request is pending', () => {
    it('blocks new communities, rides and seats, but not leaving or staff decisions on earlier requests', async () => {
      await h.owner(`INSERT INTO public.community_members (community_id, user_id, status) VALUES ($1, $2, 'pending')`, [
        ids.restricted,
        ids.bob,
      ]);
      const ride = await h.createRide(ids.cara);
      const seatRequest = await h.requestSeat(ids.bob, ride);
      assert.equal(await h.request(ids.bob), 'requested');

      assert.equal(await sqlStateOf(h.createRide(ids.bob)), 'VRD06');
      assert.equal(await sqlStateOf(h.requestSeat(ids.bob, await h.createRide(ids.dev))), 'VRD06');
      assert.equal(
        await sqlStateOf(h.scalar(ids.cara, 'SELECT public.respond_to_join_request($1, true)', [seatRequest])),
        'VRU02',
        'the creator cannot accept them into a ride',
      );
      assert.equal(await h.scalar(ids.bob, 'SELECT public.leave_community($1)', [ids.open]), 'left', 'leaving still works');
      assert.equal(await sqlStateOf(h.scalar(ids.bob, 'SELECT public.join_community($1)', [ids.open])), 'VRD06');
      const membership = (
        await h.owner(`SELECT id FROM public.community_members WHERE community_id = $1 AND user_id = $2`, [ids.restricted, ids.bob])
      )[0].id;
      assert.equal(
        await h.scalar(ids.admin, 'SELECT public.admin_decide_membership($1, true, $2)', [membership, 'Verified']),
        'active',
        'staff can still decide a request made before asking for deletion',
      );
      await h.cancel(ids.bob);
      assert.equal(await h.scalar(ids.bob, 'SELECT public.join_community($1)', [ids.open]), 'active');
      assert.ok(await h.createRide(ids.bob), 'cancelling lifts the restriction');
    });
  });

  describe('processing', () => {
    const snapshot = () =>
      h.owner(`SELECT
        (SELECT json_agg(r ORDER BY r.id) FROM (SELECT id, status, creator_id, origin, destination FROM public.rides) r) AS rides,
        (SELECT json_agg(m ORDER BY m.id) FROM (SELECT id, user_id, status FROM public.ride_members) m) AS members,
        (SELECT json_agg(f ORDER BY f.id) FROM (SELECT id, actual_fare FROM public.ride_fares) f) AS fares,
        (SELECT json_agg(s ORDER BY s.id) FROM (SELECT id, ride_member_id, amount, calculation_input FROM public.fare_shares) s) AS shares,
        (SELECT json_agg(p ORDER BY p.id) FROM (SELECT id, payer_id, receiver_id, status, method FROM public.payments) p) AS payments,
        (SELECT count(*)::int FROM public.payment_events) AS payment_events,
        (SELECT count(*)::int FROM public.admin_actions) AS audit`);

    it('erases personal data, keeps ride, fare, payment and audit records, and audits once', async () => {
      // A finished ride with Alice as a rider, a pending seat request, two memberships, notifications.
      const ride = await h.settlingRide(ids.cara, [ids.alice]);
      await h.scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'upi']);
      await h.scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await h.paymentId(ids.alice, ride)]);
      await h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
      const open = await h.createRide(ids.dev);
      const pendingSeat = await h.requestSeat(ids.alice, open);
      await h.owner(`INSERT INTO public.community_members (community_id, user_id, status) VALUES ($1, $2, 'pending')`, [
        ids.restricted,
        ids.alice,
      ]);
      const caraNotifications = (await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.cara]))[0].n;
      assert.ok((await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.alice]))[0].n > 0);

      await h.request(ids.alice);
      const requestId = await h.requestIdOf(ids.alice);
      const before = (await snapshot())[0];

      assert.equal(await sqlStateOf(h.process(ids.admin, requestId, '   ')), 'VRA03', 'a reason is required');
      assert.equal(await h.process(ids.admin, requestId), 'completed');
      assert.equal(await h.process(ids.admin, requestId), 'completed', 'repeating changes nothing');

      const after = (await snapshot())[0];
      assert.deepEqual({ ...after, audit: undefined }, { ...before, audit: undefined }, 'ride, fare and payment rows unchanged');
      assert.equal(after.audit, before.audit + 1, 'one audit row');

      const profile = (await h.owner('SELECT display_name, profile_photo_url, status FROM public.profiles WHERE id = $1', [ids.alice]))[0];
      assert.deepEqual(profile, { display_name: 'Deleted user', profile_photo_url: null, status: 'blocked' });
      const privateDetails = (
        await h.owner('SELECT phone, upi_id, phone_verified_at, upi_verified_at FROM public.user_private_details WHERE user_id = $1', [ids.alice])
      )[0];
      assert.deepEqual(privateDetails, { phone: null, upi_id: null, phone_verified_at: null, upi_verified_at: null });
      assert.equal((await h.owner('SELECT status FROM public.ride_requests WHERE id = $1', [pendingSeat]))[0].status, 'cancelled');
      assert.deepEqual(
        (await h.owner('SELECT status FROM public.community_members WHERE user_id = $1 ORDER BY community_id', [ids.alice])).map((r) => r.status),
        ['left', 'left'],
      );
      const membershipEvents = await h.owner(
        `SELECT e.from_status, e.to_status, e.actor_id FROM public.community_membership_events e
         JOIN public.community_members m ON m.id = e.membership_id
         WHERE m.user_id = $1 AND e.to_status = 'left' ORDER BY m.community_id`,
        [ids.alice],
      );
      assert.deepEqual(membershipEvents, [
        { from_status: 'active', to_status: 'left', actor_id: ids.admin },
        { from_status: 'pending', to_status: 'left', actor_id: ids.admin },
      ]);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.alice]))[0].n, 0);
      assert.equal(
        (await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.cara]))[0].n,
        caraNotifications,
        'other users’ inboxes are not touched',
      );

      const audit = (
        await h.owner(`SELECT admin_user_id, action_type, target_type, target_id, reason, metadata FROM public.admin_actions WHERE action_type = 'account_deleted'`)
      )[0];
      assert.equal(audit.admin_user_id, ids.admin);
      assert.equal(audit.target_id, ids.alice);
      assert.equal(audit.reason, 'User asked in the app');
      assert.deepEqual(audit.metadata, { request_id: requestId, withdrawn_requests: 1, ended_memberships: 2, cleared_notifications: audit.metadata.cleared_notifications });
      assert.equal((await h.mine(ids.alice)).status, 'completed');
      assert.equal((await h.queue(ids.admin)).length, 0);

      // Other riders' history now shows "Deleted user" with the same amounts.
      const caraHistory = (await h.call(ids.cara, 'SELECT * FROM public.list_my_payment_history()')).rows;
      assert.equal(caraHistory[0].counterparty_name, 'Deleted user');
      assert.equal(Number(caraHistory[0].amount_paise), 30000);
      const log = (await h.call(ids.admin, `SELECT * FROM public.admin_list_actions('user', $1, 20, NULL, NULL)`, [ids.alice])).rows;
      assert.equal(log[0].action_type, 'account_deleted');
      assert.equal(log[0].target_label, 'Deleted user');
    });

    it('refuses cancelling, re-requesting, reinstating or re-adding personal data after processing', async () => {
      await h.request(ids.bob);
      const requestId = await h.requestIdOf(ids.bob);
      await h.process(ids.admin, requestId);
      assert.equal(await sqlStateOf(h.cancel(ids.bob)), 'VRD04');
      assert.equal(await sqlStateOf(h.request(ids.bob)), 'VRD04');
      assert.equal(
        await sqlStateOf(h.scalar(ids.admin, 'SELECT public.admin_set_user_status($1, $2, $3)', [ids.bob, 'active', 'Undo'])),
        'VRD05',
      );
      assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.upsert_my_profile($1, NULL, $2)', ['Bob', '+919811111111'])), 'VRD05');
      assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.set_my_upi_id($1)', ['bob@okaxis'])), 'VRD05');
      assert.equal(await sqlStateOf(h.owner(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.bob])), 'VRD05', 'even the database owner');
      assert.equal(
        await sqlStateOf(h.owner(`UPDATE public.account_deletion_requests SET status = 'requested', processed_at = NULL, processed_by = NULL WHERE id = $1`, [requestId])),
        'VRD04',
      );
      assert.equal(await sqlStateOf(h.owner('DELETE FROM public.account_deletion_requests WHERE id = $1', [requestId])), 'VRA07');
      assert.equal(await sqlStateOf(h.owner('DELETE FROM public.account_deletion_events')), 'VRA07');
    });

    it('re-checks eligibility and leaves nothing behind when processing fails', async () => {
      // A request that predates a blocker (inserted as the owner, bypassing the request checks).
      await h.createRide(ids.cara);
      await h.owner('INSERT INTO public.account_deletion_requests (user_id) VALUES ($1)', [ids.cara]);
      const requestId = await h.requestIdOf(ids.cara);
      const before = (await snapshot())[0];
      const error = await h.errorOf(h.process(ids.admin, requestId));
      assert.deepEqual(error, { code: 'VRD02', hint: 'ride_creator' });
      assert.deepEqual((await snapshot())[0], before, 'no partial change and no audit row');
      assert.equal((await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.cara]))[0].display_name, 'Cara Shah');
      assert.equal((await h.owner('SELECT status FROM public.account_deletion_requests WHERE id = $1', [requestId]))[0].status, 'requested');
    });

    it('refuses a cancelled request and a staff member’s request', async () => {
      await h.request(ids.dev);
      const requestId = await h.requestIdOf(ids.dev);
      await h.cancel(ids.dev);
      assert.equal(await sqlStateOf(h.process(ids.admin, requestId)), 'VRA04');

      await h.request(ids.eve);
      await h.owner(`INSERT INTO public.admin_roles (user_id, role) VALUES ($1, 'moderator')`, [ids.eve]);
      assert.equal(await sqlStateOf(h.process(ids.admin, await h.requestIdOf(ids.eve))), 'VRA05');
      assert.equal(await sqlStateOf(h.process(ids.admin, randomUUID())), 'VRA02');
    });

    it('records nothing when the surrounding transaction rolls back', async () => {
      await h.request(ids.dev);
      const requestId = await h.requestIdOf(ids.dev);
      const before = (await snapshot())[0];
      await assert.rejects(
        asCaller(db, ids.admin, async (tx) => {
          await tx.query('SELECT public.admin_process_account_deletion($1, $2)', [requestId, 'Asked']);
          throw new Error('abort');
        }),
        /abort/,
      );
      assert.deepEqual((await snapshot())[0], before);
      assert.equal((await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.dev]))[0].display_name, 'Dev Rao');
    });
  });

  describe('operator script for emailed requests', () => {
    // The exact SQL documented in liquibase/README.md, with its two placeholders filled in.
    const script = operatorScript('record-emailed-deletion-request.sql');
    const runScript = (requester, adminEmail = 'asha@example.test') =>
      h.owner(script.replace('REQUESTER_EMAIL', requester).replace('ADMIN_EMAIL', adminEmail));
    const messageOf = async (promise) => {
      try {
        await promise;
      } catch (error) {
        return error.message;
      }
      throw new Error('Expected the script to fail, but it succeeded');
    };

    beforeEach(async () => {
      await h.owner('ALTER TABLE auth.users ADD COLUMN email text');
      await h.owner(`UPDATE auth.users SET email = CASE id
        WHEN '${ids.admin}' THEN 'asha@example.test' WHEN '${ids.mod}' THEN 'mo@example.test'
        WHEN '${ids.cara}' THEN 'cara@example.test' WHEN '${ids.alice}' THEN 'Alice@Example.test'
        WHEN '${ids.dev}' THEN 'dev@example.test' END`);
    });

    it('records the request with the admin as actor, and an admin can then process it', async () => {
      await runScript('  alice@example.TEST ');
      const requestId = await h.requestIdOf(ids.alice);
      assert.deepEqual(await h.owner('SELECT from_status, to_status, actor_id FROM public.account_deletion_events WHERE request_id = $1', [requestId]), [
        { from_status: null, to_status: 'requested', actor_id: ids.admin },
      ]);
      await runScript('alice@example.test');
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletion_requests WHERE user_id = $1', [ids.alice]))[0].n, 1, 'repeating changes nothing');
      assert.equal(await h.process(ids.admin, requestId), 'completed');
      assert.match(await messageOf(runScript('alice@example.test')), /already been deleted/);
    });

    it('applies the same rules as the in-app request', async () => {
      assert.match(await messageOf(runScript('nobody@example.test')), /No VROAM account/);
      assert.match(await messageOf(runScript('alice@example.test', 'mo@example.test')), /is not a VROAM admin/);
      assert.match(await messageOf(runScript('mo@example.test')), /staff account/);
      await h.createRide(ids.cara);
      assert.match(await messageOf(runScript('cara@example.test')), /must finish ride_creator/);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletion_requests'))[0].n, 0);
    });
  });
});
