// Changelog 022 (VROAM-25): a phone number and a UPI ID are required. Checks setup saving both
// together (and refusing either missing, malformed or a phone number already in use, with
// nothing partly saved and retries harmless), setup unable to finish without them on the old
// two-step path, both being changeable but never removable on every write path (old functions
// and direct column writes included), account deletion still clearing both, every ride and seat
// request function (current and older) refusing a person without them, with nothing saved, a
// retried post that was already saved still returning the first result, existing users without
// them still able to finish, settle and complete current rides, chat and delete their account,
// and the apply/rollback/re-apply round trip. Format checks only: nothing is marked verified.
// Run with `npm run test:db`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  clearContactDetails,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  SUPABASE_AUTH_SIGN_IN_TABLES,
  withoutContactFixture,
} from './harness.mjs';
import { TERMS } from './rideChatFixtures.mjs';

const changesets = loadChangesets();
const vroam25 = changesets.filter((cs) => cs.file.endsWith('022-require-phone-upi.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // creator with details
  alice: '00000000-0000-4000-8000-00000000000a', // rider with details
  lena: '00000000-0000-4000-8000-0000000000e1', // set up before VROAM-25, no details
  nora: '00000000-0000-4000-8000-0000000000e2', // new sign-up
  a: '40000000-0000-4000-8000-00000000000a',
};
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const START = [19.2289, 72.857208];
const END = [19.022978, 72.856978];
const PICKUP = [19.2041, 72.8514];
const DROPOFF = [19.0176, 72.8562];

const CREATE_ARGS = (key) => [key, 'Borivali East', 'VJTI Campus', hoursFromNow(3), 4, 'cab', 'equal', null, null, [ids.a]];
/** Every ride-creation function, current and older (older ones now refuse for pins anyway). */
const CREATE_APPS = {
  pinned: (key) => ['SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [...CREATE_ARGS(key), ...START, ...END]],
  plain: (key) => ['SELECT public.create_ride($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id', CREATE_ARGS(key)],
};
/** Every seat request function, current and older. */
const REQUEST_APPS = {
  cab: (key, ride) => ['SELECT * FROM public.request_to_join_with_cab_notice($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [key, ride, 'Kandivali', 'Dadar', ...PICKUP, ...DROPOFF, true, true]],
  shared: (key, ride) => ['SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [key, ride, 'Kandivali', 'Dadar', ...PICKUP, ...DROPOFF, true]],
  pins: (key, ride) => ['SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, ride, 'Kandivali', 'Dadar', ...PICKUP, ...DROPOFF]],
  plain: (key, ride) => ['SELECT * FROM public.request_to_join($1, $2, $3, $4)', [key, ride, 'Kandivali', 'Dadar']],
};

/** The SQLSTATE and hint a promise rejects with. */
async function errorOf(promise) {
  try {
    await promise;
  } catch (error) {
    return { code: error.code, hint: error.hint ?? null };
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}
const MISSING = { code: 'P0002', hint: 'VRK01' };
const NOT_REMOVABLE = { code: '23514', hint: 'VRK02' };

async function freshDatabase(list = changesets) {
  const db = await createDatabase();
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, list);
  await withoutContactFixture(db);
  const people = [[ids.admin, 'Admin'], [ids.cara, 'Cara Shah'], [ids.alice, 'Alice Iyer'], [ids.lena, 'Lena Roy']];
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${[...people.map(([id]) => id), ids.nora].map((id) => `('${id}')`).join(', ')};
    INSERT INTO public.profiles (id, display_name, onboarding_completed_at) VALUES
      ${people.map(([id, name]) => `('${id}', '${name}', now())`).join(', ')};
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919800000002', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919800000003', 'alice@okicici');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'), ('${ids.a}', '${ids.lena}', 'active');
  `);
  return db;
}

function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = async (userId, sql, params) => Object.values((await call(userId, sql, params)).rows[0])[0];
  const owner = async (sql, params) => (await db.query(sql, params)).rows;
  const details = async (userId) =>
    (await owner('SELECT phone, upi_id, phone_verified_at, upi_verified_at FROM public.user_private_details WHERE user_id = $1', [userId]))[0];
  const counts = async () =>
    (
      await owner(`SELECT (SELECT count(*)::int FROM public.rides) AS rides,
        (SELECT count(*)::int FROM public.ride_members) AS members,
        (SELECT count(*)::int FROM public.ride_requests) AS requests,
        (SELECT count(*)::int FROM public.notifications) AS notifications`)
    )[0];
  const createRide = async (creator = ids.cara, key = randomUUID()) => (await call(creator, ...CREATE_APPS.pinned(key))).rows[0].id;
  return { call, scalar, owner, details, counts, createRide };
}

describe('changelog 022 round trip', () => {
  it('applies, rolls back and re-applies', async () => {
    const db = await freshDatabase();
    try {
      assert.deepEqual(
        vroam25.map((cs) => cs.id),
        [
          'vroam:074-save-my-setup-details',
          'vroam:075-set-my-phone',
          'vroam:076-complete-onboarding-needs-contact',
          'vroam:077-keep-contact-details',
          'vroam:078-rides-need-contact-details',
        ],
      );
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM pg_proc WHERE proname IN ('save_my_setup_details', 'set_my_phone', 'keep_contact_details', 'require_contact_details')) AS functions,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('user_private_details_require_contact', 'rides_require_contact_details', 'ride_requests_require_contact_details')) AS triggers,
            (SELECT prosrc LIKE '%VRK01%' FROM pg_proc WHERE proname = 'complete_my_onboarding') AS onboarding_needs_contact,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'user_private_details' AND column_name IN ('phone', 'upi_id') AND is_nullable = 'YES') AS nullable_columns`)
        ).rows[0];
      // The columns stay nullable: older accounts have none, and account deletion clears them.
      const applied = { functions: 4, triggers: 3, onboarding_needs_contact: true, nullable_columns: 2 };
      assert.deepEqual(await state(), applied);
      await rollbackChangesets(db, vroam25);
      assert.deepEqual(await state(), { functions: 0, triggers: 0, onboarding_needs_contact: false, nullable_columns: 2 });
      // Rolled back: a person without details can post again (the fixture is off).
      const h = helpers(db);
      assert.ok(await h.createRide(ids.lena));
      await applyChangesets(db, vroam25);
      await withoutContactFixture(db);
      assert.deepEqual(await state(), applied);
      assert.deepEqual(await errorOf(h.createRide(ids.lena)), MISSING);
    } finally {
      await db.close();
    }
  });
});

describe('phone number and UPI ID required (changelog 022)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  describe('profile setup', () => {
    const save = (userId, name, phone, upi) =>
      h.call(userId, 'SELECT public.save_my_setup_details($1, NULL, $2, $3)', [name, phone, upi]);

    it('refuses a missing phone number or UPI ID, saving nothing', async () => {
      for (const [phone, upi] of [[null, 'nora@okaxis'], ['', 'nora@okaxis'], ['  ', 'nora@okaxis'], ['+919811111111', null], ['+919811111111', ' '], [null, null]]) {
        assert.deepEqual(await errorOf(save(ids.nora, 'Nora Pai', phone, upi)), MISSING, `${phone} / ${upi}`);
      }
      assert.deepEqual(await h.owner('SELECT id FROM public.profiles WHERE id = $1', [ids.nora]), []);
      assert.equal(await h.details(ids.nora), undefined);
    });

    it('refuses a malformed value or a phone number already in use, saving nothing', async () => {
      assert.equal((await errorOf(save(ids.nora, 'Nora Pai', '98111', 'nora@okaxis'))).code, '23514');
      assert.equal((await errorOf(save(ids.nora, 'Nora Pai', '+919811111111', 'nora at okaxis'))).code, '23514');
      assert.equal((await errorOf(save(ids.nora, 'Nora Pai', '+919800000002', 'nora@okaxis'))).code, '23505');
      assert.deepEqual(await h.owner('SELECT id FROM public.profiles WHERE id = $1', [ids.nora]), []);
    });

    it('saves name, phone and UPI ID together; a retry changes nothing; setup then finishes', async () => {
      await save(ids.nora, 'Nora Pai', '+919811111111', 'nora.pai@okaxis');
      await save(ids.nora, 'Nora Pai', '+919811111111', 'nora.pai@okaxis');
      assert.deepEqual(await h.details(ids.nora), {
        phone: '+919811111111',
        upi_id: 'nora.pai@okaxis',
        phone_verified_at: null,
        upi_verified_at: null,
      });
      assert.ok(await h.scalar(ids.nora, 'SELECT public.complete_my_onboarding()'));
    });
  });

  describe('older two-step setup', () => {
    it('can’t finish without both, then finishes once both are saved', async () => {
      const user = randomUUID();
      await db.exec(`INSERT INTO auth.users (id) VALUES ('${user}')`);
      await h.call(user, 'SELECT public.upsert_my_profile($1, NULL, NULL)', ['Old App']);
      assert.deepEqual(await errorOf(h.call(user, 'SELECT public.complete_my_onboarding()')), MISSING);
      await h.call(user, 'SELECT public.set_my_upi_id($1)', ['old.app@ybl']);
      assert.deepEqual(await errorOf(h.call(user, 'SELECT public.complete_my_onboarding()')), MISSING);
      await h.call(user, 'SELECT public.upsert_my_profile($1, NULL, $2)', ['Old App', '+919822222222']);
      assert.ok(await h.scalar(user, 'SELECT public.complete_my_onboarding()'));
    });
  });

  describe('changing but not removing', () => {
    it('lets the owner change both through the current and older functions', async () => {
      await h.call(ids.alice, 'SELECT public.set_my_phone($1)', ['+919833333333']);
      await h.call(ids.alice, 'SELECT public.set_my_upi_id($1)', ['alice.new@okicici']);
      assert.deepEqual(await h.details(ids.alice), {
        phone: '+919833333333',
        upi_id: 'alice.new@okicici',
        phone_verified_at: null,
        upi_verified_at: null,
      });
      await h.call(ids.alice, 'SELECT public.upsert_my_profile($1, NULL, $2)', ['Alice Iyer', '+919800000003']);
      await h.call(ids.alice, 'UPDATE public.user_private_details SET upi_id = $1 WHERE user_id = $2', ['alice@okicici', ids.alice]);
      assert.deepEqual(await h.details(ids.alice), {
        phone: '+919800000003',
        upi_id: 'alice@okicici',
        phone_verified_at: null,
        upi_verified_at: null,
      });
    });

    it('refuses removing either one on every path, changing nothing', async () => {
      const before = await h.details(ids.alice);
      assert.deepEqual(await errorOf(h.call(ids.alice, 'SELECT public.set_my_phone($1)', [''])), MISSING);
      assert.deepEqual(await errorOf(h.call(ids.alice, 'SELECT public.set_my_phone(NULL)')), MISSING);
      for (const [sql, params] of [
        ['SELECT public.set_my_upi_id(NULL)', []],
        ['SELECT public.set_my_upi_id($1)', ['   ']],
        ['SELECT public.upsert_my_profile($1, NULL, NULL)', ['Alice Iyer']],
        ['SELECT public.upsert_my_profile($1, NULL, $2)', ['Alice Iyer', '']],
        ['UPDATE public.user_private_details SET phone = NULL WHERE user_id = $1', [ids.alice]],
        ['UPDATE public.user_private_details SET upi_id = $2 WHERE user_id = $1', [ids.alice, '']],
        ['UPDATE public.user_private_details SET phone = NULL, upi_id = NULL WHERE user_id = $1', [ids.alice]],
        ['INSERT INTO public.user_private_details (user_id, phone) VALUES ($1, NULL) ON CONFLICT (user_id) DO UPDATE SET phone = NULL', [ids.alice]],
      ]) {
        assert.deepEqual(await errorOf(h.call(ids.alice, sql, params)), NOT_REMOVABLE, sql);
      }
      // Even the database owner can't blank them outside account deletion.
      assert.deepEqual(await errorOf(db.query('UPDATE public.user_private_details SET upi_id = NULL WHERE user_id = $1', [ids.alice])), NOT_REMOVABLE);
      assert.deepEqual(await h.details(ids.alice), before);
    });

    it('still lets a person who never had them leave them empty (older accounts)', async () => {
      await h.call(ids.lena, 'SELECT public.upsert_my_profile($1, NULL, NULL)', ['Lena Roy']);
      assert.deepEqual(await h.details(ids.lena), { phone: null, upi_id: null, phone_verified_at: null, upi_verified_at: null });
    });
  });

  describe('new rides and seat requests', () => {
    it('refuses every ride-creation function for a person without both, saving nothing', async () => {
      const before = await h.counts();
      for (const [app, build] of Object.entries(CREATE_APPS)) {
        const error = await errorOf(h.call(ids.lena, ...build(randomUUID())));
        // The plain function (pre-VROAM-17 apps) is refused for pins first (changelog 020).
        if (app === 'plain') assert.notEqual(error.code, '00000');
        else assert.deepEqual(error, MISSING, app);
      }
      // A UPI ID alone or a phone number alone isn't enough.
      await h.call(ids.lena, 'SELECT public.set_my_upi_id($1)', ['lena.roy@ybl']);
      assert.deepEqual(await errorOf(h.createRide(ids.lena)), MISSING);
      await clearContactDetails(db, ids.lena, { upi: true });
      await h.call(ids.lena, 'SELECT public.set_my_phone($1)', ['+919844444444']);
      assert.deepEqual(await errorOf(h.createRide(ids.lena)), MISSING);
      assert.deepEqual(await h.counts(), before);
      // Direct inserts are refused too (no table privilege, and the trigger for the owner).
      assert.equal((await errorOf(db.query(`INSERT INTO public.rides (creator_id, origin, destination, departure_time, seats_limit, ride_type, split_method, origin_lat, origin_lng, destination_lat, destination_lng)
        VALUES ($1, 'A', 'B', $2, 4, 'cab', 'equal', 19.1, 72.8, 19.0, 72.85)`, [ids.lena, hoursFromNow(3)]))).code, 'P0002');
      await clearContactDetails(db, ids.lena, { phone: true });
    });

    it('refuses every seat request function for a person without both, saving nothing', async () => {
      const ride = await h.createRide();
      const before = await h.counts();
      for (const [app, build] of Object.entries(REQUEST_APPS)) {
        const error = await errorOf(h.call(ids.lena, ...build(randomUUID(), ride)));
        if (app === 'plain') assert.notEqual(error.code, '00000');
        else assert.deepEqual(error, MISSING, app);
      }
      assert.deepEqual(await h.counts(), before);
      assert.equal((await errorOf(db.query(`INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, origin_lat, origin_lng, destination_lat, destination_lng)
        VALUES ($1, $2, 'A', 'B', 19.1, 72.8, 19.0, 72.85)`, [ride, ids.lena]))).code, 'P0002');
      // With both, the same request goes through.
      const call = REQUEST_APPS.cab(randomUUID(), ride);
      assert.equal((await h.call(ids.alice, ...call)).rows[0].status, 'pending');
    });

    it('returns the first result for a post that was saved before the details went missing', async () => {
      const key = randomUUID();
      const first = await h.createRide(ids.cara, key);
      await clearContactDetails(db, ids.cara, { upi: true });
      try {
        assert.equal(await h.createRide(ids.cara, key), first);
        assert.deepEqual(await errorOf(h.createRide(ids.cara)), MISSING);
      } finally {
        await h.call(ids.cara, 'SELECT public.set_my_upi_id($1)', ['cara.shah@oksbi']);
      }
    });
  });

  describe('existing users without details', () => {
    it('can still accept, start, settle and complete a current ride, chat and delete their account', async () => {
      // A ride Lena posted before VROAM-25, with Alice accepted.
      await h.call(ids.lena, 'SELECT public.set_my_upi_id($1)', ['lena.roy@ybl']);
      await h.call(ids.lena, 'SELECT public.set_my_phone($1)', ['+919855555555']);
      const ride = await h.createRide(ids.lena);
      const request = (await h.call(ids.alice, ...REQUEST_APPS.cab(randomUUID(), ride))).rows[0];
      await clearContactDetails(db, ids.lena, { phone: true, upi: true });

      assert.equal(await h.scalar(ids.lena, 'SELECT public.respond_to_join_request($1, $2)', [request.request_id ?? request.id, true]), 'accepted');
      await h.call(ids.lena, 'SELECT public.accept_ride_chat_terms($1)', [TERMS]);
      await h.call(ids.lena, 'SELECT * FROM public.send_ride_message($1, $2, $3)', [ride, randomUUID(), 'Meet at the gate']);
      assert.equal(await h.scalar(ids.lena, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
      assert.equal(await h.scalar(ids.lena, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 40000]), 'finalized');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'cash']), 'payer_reported');
      const [payment] = await h.owner('SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id WHERE s.ride_id = $1', [ride]);
      assert.equal(await h.scalar(ids.lena, 'SELECT public.confirm_payment($1)', [payment.id]), 'confirmed');
      assert.equal(await h.scalar(ids.lena, 'SELECT public.complete_ride($1)', [ride]), 'completed');

      await h.call(ids.lena, 'SELECT * FROM public.delete_my_account()');
      assert.deepEqual(await h.owner('SELECT display_name FROM public.profiles WHERE id = $1', [ids.lena]), [{ display_name: 'Deleted user' }]);
    });

    it('account deletion still clears a saved phone number and UPI ID', async () => {
      assert.ok((await h.details(ids.nora)).phone);
      await h.call(ids.nora, 'SELECT * FROM public.delete_my_account()');
      assert.deepEqual(await h.details(ids.nora), { phone: null, upi_id: null, phone_verified_at: null, upi_verified_at: null });
    });

    it('never marks anything verified', async () => {
      const [{ n }] = await h.owner(
        'SELECT count(*)::int AS n FROM public.user_private_details WHERE phone_verified_at IS NOT NULL OR upi_verified_at IS NOT NULL',
      );
      assert.equal(n, 0);
    });
  });
});
