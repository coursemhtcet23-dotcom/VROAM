// Changelog 014 (VROAM-14): instant account self-deletion — every blocker for creator/rider
// and payer/receiver, admin accounts refused, what is erased and what is kept (including the
// Supabase Auth sign-in data), refusals after deletion, failures leaving nothing behind, the
// operator's email script, and access as user, admin, unrelated and signed-out callers.
// Run with `npm run test:db` (no Docker; see harness.mjs).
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
  SUPABASE_AUTH_SIGN_IN_TABLES,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const vroam14 = changesets.filter((cs) => cs.file.endsWith('014-account-deletion.sql'));
const FUNCTIONS = [
  'account_deletion_blockers',
  'get_my_account_deletion',
  'delete_account',
  'delete_my_account',
  'keep_deleted_account_anonymous',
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
const emails = {
  admin: 'asha@example.test',
  mod: 'mo@example.test',
  cara: 'cara@example.test',
  alice: 'Alice@Example.test',
  bob: 'bob@example.test',
  dev: 'dev@example.test',
  eve: 'eve@example.test',
};
const people = Object.keys(emails);
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function seed(db) {
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await db.exec(`
    INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data) VALUES ${people
      .map((p) => `('${ids[p]}', '${emails[p]}', now(), '{"full_name": "${p}"}')`)
      .join(', ')};
    INSERT INTO auth.sessions (id, user_id) VALUES ${people.map((p) => `(gen_random_uuid(), '${ids[p]}')`).join(', ')};
    INSERT INTO auth.refresh_tokens (token, user_id, session_id)
      SELECT 'token-' || s.user_id, s.user_id::text, s.id FROM auth.sessions s;
    INSERT INTO auth.identities (user_id, provider, identity_data)
      SELECT u.id, 'google', jsonb_build_object('email', u.email) FROM auth.users u;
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
    scalar(creator, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, 4, $5, $6, NULL, NULL, $7, $8, $9, $10, $11)', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(3),
      'cab',
      'equal',
      [ids.open],
      ...TEST_PINS,
    ]);
  const requestSeat = async (rider, ride) =>
    (
      await call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [
        randomUUID(),
        ride,
        'Kandivali',
        'NMIMS',
        ...TEST_PINS,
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

  const remove = (userId) => scalar(userId, 'SELECT public.delete_my_account()');
  const mine = async (userId) => (await call(userId, 'SELECT * FROM public.get_my_account_deletion()')).rows[0];
  const signIn = async (userId) =>
    (
      await owner(
        `SELECT u.email, u.phone, u.email_confirmed_at, u.raw_user_meta_data,
                COALESCE(u.banned_until = 'infinity', false) AS banned,
                (SELECT count(*)::int FROM auth.sessions s WHERE s.user_id = u.id) AS sessions,
                (SELECT count(*)::int FROM auth.refresh_tokens t WHERE t.user_id = u.id::text) AS tokens,
                (SELECT count(*)::int FROM auth.identities i WHERE i.user_id = u.id) AS identities
         FROM auth.users u WHERE u.id = $1`,
        [userId],
      )
    )[0];

  return { call, scalar, errorOf, owner, createRide, requestSeat, accept, settlingRide, paymentId, remove, mine, signIn };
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
        `SELECT to_regclass('public.account_deletions') IS NOT NULL AS deletions,
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($1)) AS functions,
                (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (
                   'account_deletions_append_only', 'profiles_keep_deleted_anonymous',
                   'user_private_details_keep_deleted_anonymous')) AS triggers`,
        [FUNCTIONS],
      )
    ).rows[0];

  it('applies, rolls back 014 (dropping its table, triggers and functions), and re-applies', async () => {
    assert.deepEqual(
      vroam14.map((cs) => cs.id),
      ['vroam:043-account-deletions', 'vroam:044-account-deletion-enforcement', 'vroam:045-account-deletion-functions'],
    );
    await applyChangesets(db, changesets);
    assert.deepEqual(await state(), { deletions: true, functions: FUNCTIONS.length, triggers: 3 });
    await rollbackChangesets(db, vroam14);
    assert.deepEqual(await state(), { deletions: false, functions: 0, triggers: 0 });
    await applyChangesets(db, vroam14);
    assert.deepEqual(await state(), { deletions: true, functions: FUNCTIONS.length, triggers: 3 });
  });
});

describe('account self-deletion', () => {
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
    it('refuses signed-out callers and gives clients no table access or internal functions', async () => {
      for (const sql of ['SELECT public.delete_my_account()', 'SELECT * FROM public.get_my_account_deletion()']) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
      for (const user of [ids.alice, ids.admin]) {
        assert.equal(await sqlStateOf(h.call(user, 'SELECT * FROM public.account_deletions')), '42501');
        assert.equal(
          await sqlStateOf(h.call(user, 'SELECT public.account_deletion_blockers($1)', [ids.cara])),
          '42501',
          'the internal blocker check is not callable',
        );
        assert.equal(
          await sqlStateOf(h.call(user, `SELECT public.delete_account($1, 'app')`, [ids.eve])),
          '42501',
          'nobody can delete another account by calling the internal function',
        );
      }
      assert.equal((await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.eve]))[0].display_name, 'Eve Nair');
    });

    it('reports each user’s own blockers and whether they hold an admin role', async () => {
      await h.createRide(ids.cara);
      assert.deepEqual(await h.mine(ids.eve), { blockers: [], is_admin: false });
      assert.deepEqual(await h.mine(ids.cara), { blockers: ['ride_creator'], is_admin: false });
      assert.equal((await h.mine(ids.mod)).is_admin, true);
      assert.equal((await h.mine(ids.admin)).is_admin, true);
    });
  });

  describe('admin accounts', () => {
    it('refuses admins and moderators, changing nothing, until the operator removes the role', async () => {
      for (const user of [ids.admin, ids.mod]) {
        assert.equal(await sqlStateOf(h.remove(user)), 'VRD03', user);
        assert.equal((await h.signIn(user)).sessions, 1, 'sign-in data untouched');
      }
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletions'))[0].n, 0);
      await h.owner('DELETE FROM public.admin_roles WHERE user_id = $1', [ids.mod]);
      assert.equal(await h.remove(ids.mod), 'deleted');
    });
  });

  describe('blockers', () => {
    const refusal = async (userId) => {
      const error = await h.errorOf(h.remove(userId));
      assert.equal(error.code, 'VRD02');
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletions WHERE user_id = $1', [userId]))[0].n, 0);
      assert.equal((await h.owner('SELECT status FROM public.profiles WHERE id = $1', [userId]))[0].status, 'active');
      assert.equal((await h.signIn(userId)).sessions, 1, 'a refusal leaves sign-in data alone');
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
      assert.equal(await h.remove(ids.alice), 'deleted', 'a confirmed share no longer blocks the payer');
      assert.deepEqual(await refusal(ids.cara), ['ride_creator'], 'the ride is not ended yet');
      await h.scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]);
      assert.equal(await h.remove(ids.cara), 'deleted');
    });
  });

  describe('deleting', () => {
    const snapshot = () =>
      h.owner(`SELECT
        (SELECT json_agg(r ORDER BY r.id) FROM (SELECT id, status, creator_id, origin, destination FROM public.rides) r) AS rides,
        (SELECT json_agg(m ORDER BY m.id) FROM (SELECT id, user_id, status FROM public.ride_members) m) AS members,
        (SELECT json_agg(f ORDER BY f.id) FROM (SELECT id, actual_fare FROM public.ride_fares) f) AS fares,
        (SELECT json_agg(s ORDER BY s.id) FROM (SELECT id, ride_member_id, amount, calculation_input FROM public.fare_shares) s) AS shares,
        (SELECT json_agg(p ORDER BY p.id) FROM (SELECT id, payer_id, receiver_id, status, method FROM public.payments) p) AS payments,
        (SELECT count(*)::int FROM public.payment_events) AS payment_events,
        (SELECT count(*)::int FROM public.admin_actions) AS audit`);

    it('erases personal and sign-in data at once, and keeps ride, fare, payment and audit records', async () => {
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
      const before = (await snapshot())[0];
      const caraSignIn = await h.signIn(ids.cara);

      assert.equal(await h.remove(ids.alice), 'deleted');

      assert.deepEqual((await snapshot())[0], before, 'ride, fare, payment and audit rows unchanged; no admin audit row');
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
        { from_status: 'active', to_status: 'left', actor_id: ids.alice },
        { from_status: 'pending', to_status: 'left', actor_id: ids.alice },
      ]);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.alice]))[0].n, 0);
      assert.equal(
        (await h.owner('SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1', [ids.cara]))[0].n,
        caraNotifications,
        'other users’ inboxes are not touched',
      );

      const record = (await h.owner('SELECT source, withdrawn_requests, ended_memberships, cleared_notifications FROM public.account_deletions WHERE user_id = $1', [ids.alice]))[0];
      assert.equal(record.source, 'app');
      assert.equal(record.withdrawn_requests, 1);
      assert.equal(record.ended_memberships, 2);
      assert.ok(record.cleared_notifications > 0);

      assert.deepEqual(await h.signIn(ids.alice), {
        email: null,
        phone: null,
        email_confirmed_at: null,
        raw_user_meta_data: {},
        banned: true,
        sessions: 0,
        tokens: 0,
        identities: 0,
      });
      assert.deepEqual(await h.signIn(ids.cara), caraSignIn, 'other users’ sign-in data is not touched');

      // Other riders' history now shows "Deleted user" with the same amounts.
      const caraHistory = (await h.call(ids.cara, 'SELECT * FROM public.list_my_payment_history()')).rows;
      assert.equal(caraHistory[0].counterparty_name, 'Deleted user');
      assert.equal(Number(caraHistory[0].amount_paise), 30000);
    });

    it('refuses deleting again, new actions, reinstating or re-adding personal data afterwards', async () => {
      assert.equal(await h.remove(ids.bob), 'deleted');
      // The access token may still be valid for a while; the database refuses anything new.
      assert.equal(await sqlStateOf(h.remove(ids.bob)), 'VRD04');
      assert.equal(await sqlStateOf(h.scalar(ids.bob, 'SELECT public.join_community($1)', [ids.open])), 'VRU01');
      assert.equal(
        await sqlStateOf(h.scalar(ids.admin, 'SELECT public.admin_set_user_status($1, $2, $3)', [ids.bob, 'active', 'Undo'])),
        'VRD05',
      );
      assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.upsert_my_profile($1, NULL, $2)', ['Bob', '+919811111111'])), 'VRD05');
      assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.set_my_upi_id($1)', ['bob@okaxis'])), 'VRD05');
      assert.equal(await sqlStateOf(h.owner(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.bob])), 'VRD05', 'even the database owner');
      assert.equal(await sqlStateOf(h.owner(`UPDATE public.account_deletions SET source = 'email' WHERE user_id = $1`, [ids.bob])), 'VRA07');
      assert.equal(await sqlStateOf(h.owner('DELETE FROM public.account_deletions WHERE user_id = $1', [ids.bob])), 'VRA07');
    });

    it('refuses an account with no VROAM profile', async () => {
      const stranger = randomUUID();
      await h.owner('INSERT INTO auth.users (id) VALUES ($1)', [stranger]);
      assert.equal(await sqlStateOf(h.remove(stranger)), 'VRD01');
    });

    it('leaves nothing behind when the surrounding transaction rolls back', async () => {
      const before = (await snapshot())[0];
      await assert.rejects(
        asCaller(db, ids.dev, async (tx) => {
          await tx.query('SELECT public.delete_my_account()');
          throw new Error('abort');
        }),
        /abort/,
      );
      assert.deepEqual((await snapshot())[0], before);
      assert.equal((await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.dev]))[0].display_name, 'Dev Rao');
      assert.equal((await h.signIn(ids.dev)).identities, 1);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletions'))[0].n, 0);
    });

    it('changes nothing if the sign-in data step fails (for example, Supabase refuses it)', async () => {
      await h.owner('ALTER TABLE auth.identities RENAME TO identities_unavailable');
      assert.ok(await sqlStateOf(h.remove(ids.dev)));
      await h.owner('ALTER TABLE auth.identities_unavailable RENAME TO identities');
      const profile = (await h.owner('SELECT display_name, status FROM public.profiles WHERE id = $1', [ids.dev]))[0];
      assert.deepEqual(profile, { display_name: 'Dev Rao', status: 'active' });
      assert.equal((await h.signIn(ids.dev)).sessions, 1);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletions'))[0].n, 0);
      assert.equal(await h.remove(ids.dev), 'deleted', 'it works once the step can run');
    });
  });

  describe('operator script for emailed requests', () => {
    // The exact SQL in liquibase/operator/, with its placeholder filled in.
    const script = readFileSync(new URL('../operator/delete-account-by-email.sql', import.meta.url), 'utf8');
    const runScript = (requester) => h.owner(script.replace('REQUESTER_EMAIL', requester));
    const messageOf = async (promise) => {
      try {
        await promise;
      } catch (error) {
        return error.message;
      }
      throw new Error('Expected the script to fail, but it succeeded');
    };

    it('deletes the account with email as the source; running it again finds no account', async () => {
      await runScript('  alice@example.TEST ');
      assert.equal((await h.owner('SELECT source FROM public.account_deletions WHERE user_id = $1', [ids.alice]))[0].source, 'email');
      assert.equal((await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.alice]))[0].display_name, 'Deleted user');
      assert.equal((await h.signIn(ids.alice)).email, null);
      assert.match(await messageOf(runScript('alice@example.test')), /No VROAM account signs in with .*may already be deleted/);
    });

    it('applies the same rules as the app and says why it refused', async () => {
      assert.match(await messageOf(runScript('nobody@example.test')), /No VROAM account/);
      assert.match(await messageOf(runScript('mo@example.test')), /admin account/);
      await h.createRide(ids.cara);
      assert.match(await messageOf(runScript('cara@example.test')), /must finish ride_creator/);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.account_deletions'))[0].n, 0);
    });
  });
});
