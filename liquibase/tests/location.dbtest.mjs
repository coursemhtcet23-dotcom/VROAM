// Changelog 016 (VROAM-17): map locations. Coordinates are complete pairs next to the text
// labels (required for new rides and requests since changelog 020; older rows may have none); exact ride coordinates reach only the creator and current accepted riders, a
// requester's pickup and drop-off only that requester and the creator; popular places are
// read-only; the geo-search limits; account deletion clears coordinates; and the
// apply/rollback/re-apply round trip. Run with `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  asCallerBeforePins,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  SUPABASE_AUTH_SIGN_IN_TABLES,
} from './harness.mjs';

const changesets = loadChangesets();
const vroam17 = changesets.filter((cs) => cs.file.endsWith('016-map-locations.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // accepted rider
  bob: '00000000-0000-4000-8000-00000000000b', // pending requester
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  olga: '00000000-0000-4000-8000-0000000000aa', // outsider: other community
  eve: '00000000-0000-4000-8000-00000000000e', // deletes her account
  a: '40000000-0000-4000-8000-00000000000a',
  b: '40000000-0000-4000-8000-00000000000b',
};
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
// Made-up points around Mumbai.
const START = [19.228900, 72.857208];
const END = [19.022978, 72.856978];
const ALICE_PICKUP = [19.2041, 72.8514];
const BOB_PICKUP = [19.1868, 72.8486];
const PLACE_IDS = [1, 2, 3, 4, 5].map((n) => `7a000000-0000-4000-8000-00000000000${n}`);

/** A database with service_role (Supabase's Edge Function role) and the auth tables. */
async function freshDatabase() {
  const db = await createDatabase();
  await db.exec(`CREATE ROLE service_role NOLOGIN; GRANT USAGE ON SCHEMA public TO service_role;`);
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, changesets);
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.alice}'),
      ('${ids.bob}'), ('${ids.dave}'), ('${ids.olga}'), ('${ids.eve}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.alice}', 'Alice Iyer'),
      ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave Rao'), ('${ids.olga}', 'Olga'), ('${ids.eve}', 'Eve');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.b}', 'Beta', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active'),
      ('${ids.a}', '${ids.eve}', 'active'), ('${ids.b}', '${ids.olga}', 'active');
  `);
  return db;
}

function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const owner = async (sql, params) => (await db.query(sql, params)).rows;
  const ownerExec = (sql) => db.exec(sql);
  const asService = (sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE service_role');
      return (await tx.query(sql, params)).rows;
    });
  const asRole = (role, sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL ROLE ${role}`);
      return (await tx.query(sql, params)).rows;
    });

  const createRide = (creator, { start = START, end = END, key = randomUUID() } = {}) =>
    scalar(
      creator,
      'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
      [key, 'Borivali East', 'VJTI Campus', hoursFromNow(3), 4, 'cab', 'equal', 'Gate 1', null, [ids.a], start?.[0] ?? null, start?.[1] ?? null, end?.[0] ?? null, end?.[1] ?? null],
    );
  // A text-only ride saved before changelog 020 made pins required.
  const createTextRide = (creator) =>
    asCallerBeforePins(db, creator, (tx) => tx.query('SELECT public.create_ride($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
      randomUUID(), 'Borivali West', 'NMIMS', hoursFromNow(3), 4, 'cab', 'equal', null, null, [ids.a],
    ])).then((r) => r.rows[0].create_ride);
  const request = async (rider, ride, pickup, { key = randomUUID(), origin = 'Kandivali', destination = 'VJTI Campus' } = {}) =>
    (
      await call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [
        key, ride, origin, destination, pickup?.[0] ?? null, pickup?.[1] ?? null, pickup ? END[0] : null, pickup ? END[1] : null,
      ])
    ).rows[0];
  const respond = (requestId, accept, creator = ids.cara) =>
    scalar(creator, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const locations = async (userId, ride) =>
    (await call(userId, 'SELECT * FROM public.get_ride_locations($1)', [ride])).rows[0];
  const point = (row, prefix) => (row[`${prefix}_lat`] === null ? null : [Number(row[`${prefix}_lat`]), Number(row[`${prefix}_lng`])]);

  return { db, call, scalar, owner, ownerExec, asService, asRole, createRide, createTextRide, request, respond, locations, point };
}

describe('changelog 016 round trip', () => {
  it('applies, rolls back (dropping every column, table, function and trigger), and re-applies', async () => {
    const db = await createDatabase();
    try {
      assert.deepEqual(
        vroam17.map((cs) => cs.id),
        [
          'vroam:049-location-coordinates',
          'vroam:050-popular-places',
          'vroam:051-popular-places-mumbai',
          'vroam:052-location-functions',
          'vroam:053-geo-usage-limits',
          'vroam:054-account-deletion-clears-locations',
        ],
      );
      const objects = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name IN ('rides', 'ride_requests', 'ride_members') AND column_name LIKE '%\\_la_' ESCAPE '\\') AS columns,
            (SELECT count(*)::int FROM pg_class WHERE relname IN ('popular_places', 'geo_usage_user', 'geo_usage_global')) AS tables,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('ride_members_copy_request_location', 'account_deletions_clear_locations')) AS triggers,
            (SELECT count(*)::int FROM pg_proc WHERE proname IN ('list_popular_places', 'is_valid_point',
               'create_ride_with_locations', 'request_to_join_with_locations', 'copy_request_location_to_member',
               'get_ride_locations', 'reserve_geo_request', 'clear_deleted_account_locations')) AS functions`)
        ).rows[0];
      await applyChangesets(db, changesets);
      assert.deepEqual(await objects(), { columns: 6, tables: 3, triggers: 2, functions: 8 });
      await rollbackChangesets(db, vroam17);
      assert.deepEqual(await objects(), { columns: 0, tables: 0, triggers: 0, functions: 0 });
      await applyChangesets(db, vroam17);
      assert.deepEqual(await objects(), { columns: 6, tables: 3, triggers: 2, functions: 8 });
    } finally {
      await db.close();
    }
  });
});

describe('map locations (changelog 016)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  describe('popular places', () => {
    it('lists the seeded places, in order, to any signed-in user', async () => {
      for (const userId of [ids.cara, ids.olga]) {
        const rows = (await h.call(userId, 'SELECT * FROM public.list_popular_places()')).rows;
        assert.deepEqual(
          rows.map((r) => [r.id, r.name, r.lat, r.lng]),
          [
            [PLACE_IDS[0], 'VJTI Campus', 19.022978, 72.856978],
            [PLACE_IDS[1], 'Matunga East', 19.018139, 72.844519],
            [PLACE_IDS[2], 'Bandra West (Turner Road)', 19.054965, 72.840104],
            [PLACE_IDS[3], 'Andheri West', 19.119674, 72.846351],
            [PLACE_IDS[4], 'Borivali East', 19.2289, 72.857208],
          ],
        );
      }
    });

    it('hides inactive places and community places from non-members', async () => {
      await h.owner(`INSERT INTO public.popular_places (id, name, lat, lng, community_id, sort_order) VALUES
        ('7a000000-0000-4000-8000-0000000000b1', 'Beta Gate', 19.1, 72.9, '${ids.b}', 1)`);
      await h.owner(`UPDATE public.popular_places SET active = false WHERE id = '${PLACE_IDS[4]}'`);
      try {
        const names = async (userId) => (await h.call(userId, 'SELECT name FROM public.list_popular_places()')).rows.map((r) => r.name);
        assert.ok((await names(ids.olga)).includes('Beta Gate'));
        assert.ok(!(await names(ids.cara)).includes('Beta Gate'));
        assert.ok(!(await names(ids.cara)).includes('Borivali East'));
      } finally {
        await h.ownerExec(`DELETE FROM public.popular_places WHERE id = '7a000000-0000-4000-8000-0000000000b1';
          UPDATE public.popular_places SET active = true WHERE id = '${PLACE_IDS[4]}'`);
      }
    });

    it('refuses direct table access and signed-out callers', async () => {
      for (const sql of [
        'SELECT * FROM public.popular_places',
        `INSERT INTO public.popular_places (name, lat, lng) VALUES ('x', 1, 1)`,
        'DELETE FROM public.popular_places',
      ]) {
        assert.equal(await sqlStateOf(h.call(ids.cara, sql)), '42501', sql);
      }
      assert.equal(await sqlStateOf(h.asRole('anon', 'SELECT * FROM public.list_popular_places()')), '42501');
      assert.equal(await sqlStateOf(h.asRole('authenticated', 'SELECT * FROM public.list_popular_places()')), '28000');
    });
  });

  describe('saving locations', () => {
    it('stores the confirmed coordinates on the ride and the creator’s seat, and a retry keeps them', async () => {
      const key = randomUUID();
      const ride = await h.createRide(ids.cara, { key });
      assert.equal(await h.createRide(ids.cara, { key, start: [1, 1], end: [2, 2] }), ride, 'same key, same ride');
      const [r] = await h.owner('SELECT * FROM public.rides WHERE id = $1', [ride]);
      assert.equal(r.origin, 'Borivali East');
      assert.deepEqual([h.point(r, 'origin'), h.point(r, 'destination')], [START, END]);
      const [m] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1', [ride]);
      assert.deepEqual([h.point(m, 'origin'), h.point(m, 'destination')], [START, END]);
    });

    it('keeps text-only rides and requests saved before changelog 020 working', async () => {
      const legacy = await h.createTextRide(ids.cara);
      const [row] = await h.owner('SELECT origin_lat, destination_lat FROM public.rides WHERE id = $1', [legacy]);
      assert.equal(row.origin_lat, null);
      assert.equal(row.destination_lat, null);
      // Since changelog 020 a new ride needs both ends pinned (more cases in requirePins.dbtest.mjs).
      assert.equal(await sqlStateOf(h.createRide(ids.cara, { start: null, end: null })), 'VRG01');
      assert.equal(await sqlStateOf(h.createRide(ids.cara, { start: START, end: null })), 'VRG01');

      const legacyRequest = (
        await asCallerBeforePins(h.db, ids.alice, (tx) =>
          tx.query('SELECT * FROM public.request_to_join($1, $2, $3, $4)', [randomUUID(), legacy, 'Kandivali', 'NMIMS']),
        )
      ).rows[0];
      assert.equal(await h.respond(legacyRequest.request_id, true), 'accepted');
      const [member] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [legacy, ids.alice]);
      assert.equal(member.origin, 'Kandivali');
      assert.equal(member.origin_lat, null);
      const loc = await h.locations(ids.alice, legacy);
      assert.equal(loc.origin_lat, null);
      assert.equal(loc.my_pickup_lat, null);
    });

    it('rejects missing, partial and out-of-range coordinates, in the functions and the tables', async () => {
      for (const [start, end] of [
        [[19, null], END],
        [[null, 72], END],
        [START, [91, 72]],
        [START, [19, 181]],
        [[-90.5, 0], END],
        [[Number.NaN, 72], END],
      ]) {
        const sql =
          'SELECT public.create_ride_with_locations($1, $2, $3, $4, 4, $5, $6, NULL, NULL, $7, $8, $9, $10, $11)';
        const state = await sqlStateOf(
          h.call(ids.cara, sql, [randomUUID(), 'A', 'B', hoursFromNow(3), 'cab', 'equal', [ids.a], start[0], start[1], end[0], end[1]]),
        );
        assert.equal(state, 'VRG01', JSON.stringify([start, end]));
      }
      const ride = await h.createRide(ids.cara);
      assert.equal(
        await sqlStateOf(
          h.call(ids.bob, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, NULL, NULL, NULL)', [
            randomUUID(), ride, 'Kandivali', 'VJTI', 19.1,
          ]),
        ),
        'VRG01',
      );
      for (const table of ['rides', 'ride_requests', 'ride_members']) {
        assert.equal(await sqlStateOf(h.owner(`UPDATE public.${table} SET origin_lat = 19 WHERE origin_lat IS NULL`)), '23514', table);
        assert.equal(await sqlStateOf(h.owner(`UPDATE public.${table} SET origin_lat = 95, origin_lng = 72`)), '23514', table);
      }
      assert.equal(await h.scalar(ids.bob, 'SELECT count(*)::int FROM public.ride_requests WHERE ride_id = $1', [ride]), 0, 'nothing saved');
    });
  });

  describe('who can see exact coordinates', () => {
    let ride;
    let aliceRequest;
    let bobRequest;
    before(async () => {
      ride = await h.createRide(ids.cara);
      aliceRequest = await h.request(ids.alice, ride, ALICE_PICKUP);
      assert.equal(await h.respond(aliceRequest.request_id, true), 'accepted');
      bobRequest = await h.request(ids.bob, ride, BOB_PICKUP);
      assert.equal(bobRequest.status, 'pending');
    });

    it('gives an accepted rider their request’s coordinates on their seat', async () => {
      const [m] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [ride, ids.alice]);
      assert.deepEqual([h.point(m, 'origin'), h.point(m, 'destination')], [ALICE_PICKUP, END]);
    });

    it('shows the ride’s start and end to the creator and accepted riders only', async () => {
      const creator = await h.locations(ids.cara, ride);
      assert.deepEqual([h.point(creator, 'origin'), h.point(creator, 'destination')], [START, END]);
      assert.equal(creator.my_pickup_lat, null);

      const rider = await h.locations(ids.alice, ride);
      assert.deepEqual([h.point(rider, 'origin'), h.point(rider, 'destination')], [START, END]);
      assert.deepEqual([h.point(rider, 'my_pickup'), h.point(rider, 'my_dropoff')], [ALICE_PICKUP, END]);

      const pending = await h.locations(ids.bob, ride);
      assert.equal(pending.origin_lat, null, 'a pending requester doesn’t see the ride’s pins');
      assert.equal(pending.destination_lat, null);
      assert.deepEqual(h.point(pending, 'my_pickup'), BOB_PICKUP, 'but sees their own pickup');

      for (const userId of [ids.dave, ids.olga]) {
        const row = await h.locations(userId, ride);
        assert.ok(Object.values(row).every((v) => v === null), userId);
      }
      assert.ok(Object.values(await h.locations(ids.dave, randomUUID())).every((v) => v === null), 'unknown ride');
      assert.equal(await sqlStateOf(h.asRole('anon', 'SELECT * FROM public.get_ride_locations($1)', [ride])), '42501');
      assert.equal(await sqlStateOf(h.asRole('authenticated', 'SELECT * FROM public.get_ride_locations($1)', [ride])), '28000');
    });

    it('keeps coordinates out of direct table reads for everyone else', async () => {
      // rides: creator only.
      for (const userId of [ids.alice, ids.bob, ids.dave, ids.olga]) {
        assert.equal(await h.scalar(userId, 'SELECT count(*)::int FROM public.rides WHERE id = $1', [ride]), 0, userId);
      }
      // ride_requests: the requester and the creator only, and since changelog 017 without the
      // coordinate columns (riderPins.dbtest.mjs).
      const requestRows = async (userId) =>
        (await h.call(userId, 'SELECT user_id FROM public.ride_requests WHERE ride_id = $1 ORDER BY user_id', [ride])).rows;
      assert.equal((await requestRows(ids.cara)).length, 2);
      assert.deepEqual((await requestRows(ids.bob)).map((r) => r.user_id), [ids.bob]);
      assert.deepEqual((await requestRows(ids.alice)).map((r) => r.user_id), [ids.alice], 'a rider can’t see other requests');
      assert.deepEqual(await requestRows(ids.dave), []);
      // ride_members: own seat only.
      const memberRows = async (userId) =>
        (await h.call(userId, 'SELECT user_id FROM public.ride_members WHERE ride_id = $1', [ride])).rows.map((r) => r.user_id);
      assert.deepEqual(await memberRows(ids.alice), [ids.alice]);
      assert.deepEqual(await memberRows(ids.bob), []);
      // Feeds and ride details keep returning labels, never coordinates.
      for (const fn of ['list_community_rides', 'get_ride', 'list_ride_members', 'list_ride_requests']) {
        const [{ result }] = await h.owner(
          `SELECT string_agg(pg_get_function_result(p.oid), ' ') AS result FROM pg_proc p WHERE p.proname = $1`,
          [fn],
        );
        assert.doesNotMatch(result, /_lat|_lng/, fn);
      }
    });

    it('removes access to the ride’s pins when a rider leaves or is removed', async () => {
      const other = await h.createRide(ids.cara);
      for (const rider of [ids.alice, ids.dave]) {
        assert.equal(await h.respond((await h.request(rider, other, ALICE_PICKUP)).request_id, true), 'accepted');
        assert.notEqual((await h.locations(rider, other)).origin_lat, null);
      }
      await h.call(ids.alice, 'SELECT public.leave_ride($1)', [other]);
      const [daveSeat] = await h.owner('SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [other, ids.dave]);
      await h.call(ids.cara, 'SELECT public.remove_ride_member($1)', [daveSeat.id]);
      for (const rider of [ids.alice, ids.dave]) {
        const row = await h.locations(rider, other);
        assert.equal(row.origin_lat, null, rider);
        assert.equal(row.destination_lat, null, rider);
        assert.deepEqual(h.point(row, 'my_pickup'), ALICE_PICKUP, 'their own pickup stays theirs');
      }
    });

    it('doesn’t change an existing pending request’s coordinates on a repeated request', async () => {
      const again = await h.request(ids.bob, ride, [19.5, 72.5]);
      assert.equal(again.request_id, bobRequest.request_id);
      const [row] = await h.owner('SELECT * FROM public.ride_requests WHERE id = $1', [bobRequest.request_id]);
      assert.deepEqual(h.point(row, 'origin'), BOB_PICKUP);
    });
  });

  describe('geo-search limits', () => {
    const reserve = (userId) => h.asService('SELECT public.reserve_geo_request($1) AS r', [userId]).then((r) => r[0].r);
    beforeEach(() => h.ownerExec('DELETE FROM public.geo_usage_user; DELETE FROM public.geo_usage_global'));
    // Seeds a window and the next one, so a test can't straddle a boundary.
    const seedUser = (userId, kind, count) =>
      h.owner(
        `INSERT INTO public.geo_usage_user (user_id, window_kind, window_start, requests)
         SELECT $1, $2, w, $3 FROM (VALUES
           (date_trunc($2, clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
           (date_trunc($2, (clock_timestamp() + ('1 ' || $2)::interval) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) v(w)`,
        [userId, kind, count],
      );

    it('is callable only by service_role, and stores no text or coordinates', async () => {
      assert.equal(await sqlStateOf(h.call(ids.cara, 'SELECT public.reserve_geo_request($1)', [ids.cara])), '42501');
      assert.equal(await sqlStateOf(h.asRole('anon', 'SELECT public.reserve_geo_request($1)', [ids.cara])), '42501');
      for (const table of ['geo_usage_user', 'geo_usage_global']) {
        assert.equal(await sqlStateOf(h.call(ids.cara, `SELECT * FROM public.${table}`)), '42501', table);
      }
      assert.equal(await reserve(ids.cara), 'ok');
      const columns = (
        await h.owner(`SELECT column_name FROM information_schema.columns WHERE table_name IN ('geo_usage_user', 'geo_usage_global')`)
      ).map((r) => r.column_name);
      assert.deepEqual([...new Set(columns)].sort(), ['requests', 'user_id', 'window_kind', 'window_start']);
      assert.deepEqual(
        (await h.owner('SELECT window_kind, requests FROM public.geo_usage_user ORDER BY window_kind')).map((r) => [r.window_kind, r.requests]),
        [['day', 1], ['minute', 1]],
      );
    });

    it('stops a user after 20 requests a minute and 200 a day', async () => {
      await seedUser(ids.alice, 'minute', 20);
      assert.equal(await reserve(ids.alice), 'user_minute');
      assert.equal(await reserve(ids.bob), 'ok', 'other users are unaffected');
      await h.owner('DELETE FROM public.geo_usage_user');
      await seedUser(ids.alice, 'day', 200);
      assert.equal(await reserve(ids.alice), 'user_day');
    });

    it('allows 4 requests a second and stops at 2,700 in 24 hours overall', async () => {
      await h.owner(`INSERT INTO public.geo_usage_global (window_kind, window_start, requests)
        SELECT 'second', date_trunc('second', clock_timestamp()) + s * interval '1 second', 4 FROM generate_series(0, 3) s`);
      assert.equal(await reserve(ids.alice), 'global_rate');
      await h.owner('DELETE FROM public.geo_usage_global');
      await h.owner(`INSERT INTO public.geo_usage_global (window_kind, window_start, requests) VALUES
        ('hour', date_trunc('hour', clock_timestamp()) - interval '23 hours', 2000),
        ('hour', date_trunc('hour', clock_timestamp()), 700)`);
      assert.equal(await reserve(ids.alice), 'global_day');
      await h.owner(`UPDATE public.geo_usage_global SET window_start = window_start - interval '2 hours'
        WHERE requests = 2000`);
      assert.equal(await reserve(ids.alice), 'ok', 'older hours drop out of the rolling day');
    });

    it('rejects a missing user', async () => {
      assert.equal(await sqlStateOf(h.asService('SELECT public.reserve_geo_request(NULL)')), '22023');
    });
  });

  describe('account deletion', () => {
    it('clears the user’s pickup coordinates, the pins of rides they created, and their counters', async () => {
      const own = await h.createRide(ids.eve);
      await h.call(ids.eve, 'SELECT public.cancel_ride($1)', [own]);
      const other = await h.createRide(ids.cara);
      const req = await h.request(ids.eve, other, ALICE_PICKUP);
      await h.call(ids.eve, 'SELECT public.withdraw_join_request($1)', [req.request_id]);
      await h.asService('SELECT public.reserve_geo_request($1)', [ids.eve]);

      assert.equal(await h.scalar(ids.eve, 'SELECT public.delete_my_account()'), 'deleted');

      const [ride] = await h.owner('SELECT * FROM public.rides WHERE id = $1', [own]);
      assert.equal(ride.origin, 'Borivali East', 'labels stay for other riders’ history');
      assert.equal(ride.origin_lat, null);
      assert.equal(ride.destination_lng, null);
      const [seat] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1', [own]);
      assert.equal(seat.origin_lat, null);
      const [request] = await h.owner('SELECT * FROM public.ride_requests WHERE id = $1', [req.request_id]);
      assert.equal(request.origin, 'Kandivali');
      assert.equal(request.origin_lat, null);
      assert.equal(await h.owner('SELECT 1 FROM public.geo_usage_user WHERE user_id = $1', [ids.eve]).then((r) => r.length), 0);
      const [cara] = await h.owner('SELECT origin_lat FROM public.rides WHERE id = $1', [other]);
      assert.equal(Number(cara.origin_lat), START[0], 'other people’s rides keep their pins');
    });
  });
});
