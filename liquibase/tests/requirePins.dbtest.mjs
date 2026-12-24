// Changelog 020 (VROAM-23): every new ride and seat request needs both places pinned on the
// map. Checks every ride and request function (current and those older app versions call),
// direct inserts (even by the database owner), missing, partial and out-of-range pins, that
// nothing is partly saved, that saved pins match what was sent (never swapped), retries and
// existing pending requests, rows saved before the change, "Book a cab" on a new ride, account
// deletion clearing a pending request's pins as it cancels it (changeset 072; the race with an
// acceptance is in concurrency.pgtest.mjs), and the apply/rollback/re-apply round trip. Account deletion clearing pins is checked in
// location.dbtest.mjs, which runs with this changelog applied. Run with `npm run test:db`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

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
const vroam23 = changesets.filter((cs) => cs.file.endsWith('020-require-pins.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // rider
  amy: '00000000-0000-4000-8000-0000000000a2', // rider
  bob: '00000000-0000-4000-8000-00000000000b', // rider
  dev: '00000000-0000-4000-8000-0000000000de', // deletes their account
  a: '40000000-0000-4000-8000-00000000000a',
};
const NAMES = { [ids.cara]: 'Cara Shah', [ids.alice]: 'Alice Iyer', [ids.amy]: 'Amy Das', [ids.bob]: 'Bob Mehta', [ids.dev]: 'Dev Nair' };
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
// Made-up points around Mumbai, all different so a swap would show.
const START = [19.2289, 72.857208];
const END = [19.022978, 72.856978];
const PICKUP = { alice: [19.2041, 72.8514], amy: [19.1868, 72.8486], bob: [19.1702, 72.8491] };
const DROPOFF = { alice: [19.0176, 72.8562], amy: [19.0402, 72.8615], bob: [19.0333, 72.8444] };

/** Missing, partial and out-of-range pins: [start/pickup, end/drop-off]. */
const BAD_PINS = [
  ['both missing', [null, null], [null, null]],
  ['start or pickup missing', [null, null], END],
  ['end or drop-off missing', START, [null, null]],
  ['latitude only', [19.1, null], END],
  ['longitude only', [null, 72.8], END],
  ['drop-off latitude missing', START, [null, 72.85]],
  ['latitude above 90', [91, 72.8], END],
  ['latitude below -90', [-90.5, 72.8], END],
  ['longitude above 180', START, [19.0, 181]],
  ['longitude below -180', START, [19.0, -180.5]],
  ['not a number', [Number.NaN, 72.8], END],
];

async function freshDatabase(list = changesets) {
  const db = await createDatabase();
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, list);
  const people = Object.entries({ ...NAMES, [ids.admin]: 'Admin' });
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${people.map(([id]) => `('${id}')`).join(', ')};
    INSERT INTO public.profiles (id, display_name) VALUES ${people.map(([id, name]) => `('${id}', '${name}')`).join(', ')};
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.amy}', 'active'), ('${ids.a}', '${ids.bob}', 'active'),
      ('${ids.a}', '${ids.dev}', 'active');
  `);
  return db;
}

const CREATE_ARGS = (key = randomUUID()) => [key, 'Borivali East', 'VJTI Campus', hoursFromNow(3), 4, 'cab', 'equal', null, null, [ids.a]];
const CREATE_PLAIN = 'SELECT public.create_ride($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id';
const CREATE_PINNED = 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id';

/** The seat request function each app version calls, with the pins it would send. */
const REQUEST_APPS = {
  // VROAM-22 and later (and this app)
  cab: (key, ride, p, d) => ['SELECT * FROM public.request_to_join_with_cab_notice($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [key, ride, 'Kandivali', 'Dadar', ...p, ...d, true, true]],
  // VROAM-18 to VROAM-21
  shared: (key, ride, p, d) => ['SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [key, ride, 'Kandivali', 'Dadar', ...p, ...d, true]],
  // VROAM-17
  pins: (key, ride, p, d) => ['SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, ride, 'Kandivali', 'Dadar', ...p, ...d]],
  // before VROAM-17 (and VROAM-22 without pins): place names only
  plain: (key, ride) => ['SELECT * FROM public.request_to_join($1, $2, $3, $4)', [key, ride, 'Kandivali', 'Dadar']],
};

function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const owner = async (sql, params) => (await db.query(sql, params)).rows;
  const createRide = async (creator = ids.cara, { start = START, end = END, key = randomUUID() } = {}) =>
    (await call(creator, CREATE_PINNED, [...CREATE_ARGS(key), ...start, ...end])).rows[0].id;
  const request = async (rider, ride, { app = 'cab', pickup = PICKUP.alice, dropoff = DROPOFF.alice, key = randomUUID() } = {}) =>
    (await call(rider, ...REQUEST_APPS[app](key, ride, pickup, dropoff))).rows[0];
  const respond = async (requestId, accept = true) =>
    (await call(ids.cara, 'SELECT public.respond_to_join_request($1, $2) AS s', [requestId, accept])).rows[0].s;
  const counts = async () =>
    (
      await owner(`SELECT (SELECT count(*)::int FROM public.rides) AS rides,
        (SELECT count(*)::int FROM public.ride_members) AS members,
        (SELECT count(*)::int FROM public.ride_communities) AS audiences,
        (SELECT count(*)::int FROM public.ride_requests) AS requests`)
    )[0];
  const points = (row) => [
    row.origin_lat === null ? null : [Number(row.origin_lat), Number(row.origin_lng)],
    row.destination_lat === null ? null : [Number(row.destination_lat), Number(row.destination_lng)],
  ];
  return { db, call, owner, createRide, request, respond, counts, points };
}

describe('changelog 020 round trip', () => {
  it('applies, rolls back and re-applies', async () => {
    const db = await freshDatabase();
    try {
      assert.deepEqual(
        vroam23.map((cs) => cs.id),
        ['vroam:069-create-ride-requires-pins', 'vroam:070-request-requires-pins', 'vroam:071-require-place-pins-on-insert', 'vroam:072-account-deletion-clears-request-pins-once'],
      );
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('rides_require_place_pins', 'ride_requests_require_place_pins')) AS triggers,
            (SELECT count(*)::int FROM pg_proc WHERE proname = 'require_new_place_pins') AS check_function,
            (SELECT bool_and(prosrc LIKE '%Please update VROAM%') FROM pg_proc
              WHERE proname IN ('create_ride_with_locations', 'request_to_join_with_locations')) AS wrappers_require_pins,
            (SELECT prosrc LIKE '%origin_lat = NULL%' FROM pg_proc WHERE proname = 'delete_account') AS deletion_clears_pins_when_cancelling,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND column_name IN ('origin_lat', 'origin_lng', 'destination_lat', 'destination_lng') AND is_nullable = 'YES') AS nullable_columns`)
        ).rows[0];
      // Coordinates stay nullable on rides, ride_requests and ride_members (old rows, account deletion).
      const applied = { triggers: 2, check_function: 1, wrappers_require_pins: true, deletion_clears_pins_when_cancelling: true, nullable_columns: 12 };
      assert.deepEqual(await state(), applied);
      const h = helpers(db);
      const pinned = await h.createRide();

      await rollbackChangesets(db, vroam23);
      assert.deepEqual(await state(), { triggers: 0, check_function: 0, wrappers_require_pins: false, deletion_clears_pins_when_cancelling: false, nullable_columns: 12 });
      // Back to the changelog 016 rules: names only and one pin are allowed again.
      const textOnly = (await h.call(ids.cara, CREATE_PLAIN, CREATE_ARGS())).rows[0].id;
      const halfPinned = await h.createRide(ids.cara, { end: [null, null] });

      await applyChangesets(db, vroam23);
      assert.deepEqual(await state(), applied);
      assert.equal(await sqlStateOf(h.call(ids.cara, CREATE_PLAIN, CREATE_ARGS())), 'VRG01');
      const rows = await h.owner('SELECT id FROM public.rides WHERE id = ANY ($1)', [[pinned, textOnly, halfPinned]]);
      assert.equal(rows.length, 3, 're-applying keeps every ride');
    } finally {
      await db.close();
    }
  });
});

describe('both places pinned (changelog 020)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  describe('new rides', () => {
    it('refuses a ride from older apps that send place names only, saving nothing', async () => {
      const before = await h.counts();
      let error;
      try {
        await h.call(ids.cara, CREATE_PLAIN, CREATE_ARGS());
      } catch (e) {
        error = e;
      }
      assert.equal(error?.code, 'VRG01');
      assert.match(error.message, /^Please update VROAM/);
      assert.deepEqual(await h.counts(), before, 'no ride, seat or audience row');
    });

    for (const [label, start, end] of BAD_PINS) {
      it(`refuses a pinned ride with ${label}, saving nothing`, async () => {
        const before = await h.counts();
        assert.equal(await sqlStateOf(h.createRide(ids.cara, { start, end })), 'VRG01');
        assert.deepEqual(await h.counts(), before);
      });
    }

    it('saves the start and end exactly as sent, on the ride and the creator’s seat', async () => {
      const ride = await h.createRide(ids.cara, { start: START, end: END });
      const [row] = await h.owner('SELECT * FROM public.rides WHERE id = $1', [ride]);
      assert.deepEqual(h.points(row), [START, END]);
      const [seat] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1', [ride]);
      assert.deepEqual(h.points(seat), [START, END]);
    });

    it('a retry returns the first ride and keeps its pins, whatever the retry sends', async () => {
      const key = randomUUID();
      const ride = await h.createRide(ids.cara, { key });
      assert.equal(await h.createRide(ids.cara, { key, start: [19.5, 72.5], end: [19.6, 72.6] }), ride);
      const [row] = await h.owner('SELECT * FROM public.rides WHERE id = $1', [ride]);
      assert.deepEqual(h.points(row), [START, END]);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.rides WHERE client_request_id = $1', [key]))[0].n, 1);
    });

    it('hands the pins to its own insert only: a later call in the same transaction is still checked', async () => {
      const state = await sqlStateOf(
        asCaller(db, ids.cara, async (tx) => {
          await tx.query(CREATE_PINNED, [...CREATE_ARGS(), ...START, ...END]);
          return tx.query(CREATE_PLAIN, CREATE_ARGS());
        }),
      );
      assert.equal(state, 'VRG01');
    });
  });

  describe('new seat requests', () => {
    let ride;
    before(async () => {
      ride = await h.createRide();
    });

    it('refuses a request from older apps that send place names only, saving nothing', async () => {
      const before = await h.counts();
      let error;
      try {
        await h.request(ids.alice, ride, { app: 'plain' });
      } catch (e) {
        error = e;
      }
      assert.equal(error?.code, 'VRG01');
      assert.match(error.message, /^Please update VROAM/);
      assert.deepEqual(await h.counts(), before);
    });

    for (const app of ['cab', 'shared', 'pins']) {
      for (const [label, pickup, dropoff] of BAD_PINS) {
        it(`refuses a request through the ${app} function with ${label}, saving nothing`, async () => {
          const before = await h.counts();
          assert.equal(await sqlStateOf(h.request(ids.alice, ride, { app, pickup, dropoff })), 'VRG01');
          assert.deepEqual(await h.counts(), before);
        });
      }
    }

    for (const [app, rider] of [['cab', 'alice'], ['shared', 'amy'], ['pins', 'bob']]) {
      it(`saves the pickup and drop-off exactly as sent through the ${app} function, never swapped`, async () => {
        const own = await h.createRide();
        const req = await h.request(ids[rider], own, { app, pickup: PICKUP[rider], dropoff: DROPOFF[rider] });
        assert.equal(req.status, 'pending');
        const [row] = await h.owner('SELECT * FROM public.ride_requests WHERE id = $1', [req.request_id]);
        assert.deepEqual(h.points(row), [PICKUP[rider], DROPOFF[rider]]);
        assert.equal(await h.respond(req.request_id), 'accepted');
        const [seat] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [own, ids[rider]]);
        assert.deepEqual(h.points(seat), [PICKUP[rider], DROPOFF[rider]]);
      });
    }

    it('a retry, or a new key while a request is pending, returns the first request and its pins', async () => {
      const own = await h.createRide();
      const key = randomUUID();
      const first = await h.request(ids.alice, own, { key });
      assert.deepEqual(await h.request(ids.alice, own, { key, pickup: PICKUP.bob, dropoff: DROPOFF.bob }), first);
      assert.deepEqual(await h.request(ids.alice, own, { pickup: PICKUP.amy, dropoff: DROPOFF.amy }), first);
      const rows = await h.owner('SELECT * FROM public.ride_requests WHERE ride_id = $1', [own]);
      assert.equal(rows.length, 1);
      assert.deepEqual(h.points(rows[0]), [PICKUP.alice, DROPOFF.alice]);
    });
  });

  describe('direct inserts', () => {
    it('refuses rides and requests without both places pinned, even from the database owner', async () => {
      const ride = await h.createRide();
      const before = await h.counts();
      const rideInsert = (pins) =>
        h.owner(
          `INSERT INTO public.rides (creator_id, origin, destination, departure_time, ride_type, split_method, origin_lat, origin_lng, destination_lat, destination_lng)
           VALUES ($1, 'A', 'B', now() + interval '1 hour', 'cab', 'equal', $2, $3, $4, $5)`,
          [ids.cara, ...pins],
        );
      const requestInsert = (pins) =>
        h.owner(
          `INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, origin_lat, origin_lng, destination_lat, destination_lng)
           VALUES ($1, $2, 'A', 'B', $3, $4, $5, $6)`,
          [ride, ids.bob, ...pins],
        );
      for (const [label, start, end] of BAD_PINS) {
        assert.equal(await sqlStateOf(rideInsert([...start, ...end])), 'VRG01', `ride: ${label}`);
        assert.equal(await sqlStateOf(requestInsert([...start, ...end])), 'VRG01', `request: ${label}`);
      }
      assert.deepEqual(await h.counts(), before);
    });

    it('still range-checks pins handed over through the transaction setting', async () => {
      for (const value of ['91,72.8,19.0,72.8', '19.2,72.8', '19.2,72.8,19.0,']) {
        const state = await sqlStateOf(
          asCaller(db, ids.cara, async (tx) => {
            await tx.query(`SELECT set_config('vroam.new_place_pins', $1, true)`, [value]);
            return tx.query(CREATE_PLAIN, CREATE_ARGS());
          }),
        );
        assert.ok(['VRG01', '22P02'].includes(state), `${value}: ${state}`);
      }
    });

    it('gives clients no way to run the check function', async () => {
      const [row] = await h.owner(`SELECT
        has_function_privilege('authenticated', 'public.require_new_place_pins()', 'EXECUTE') AS authenticated,
        has_function_privilege('anon', 'public.require_new_place_pins()', 'EXECUTE') AS anon`);
      assert.deepEqual(row, { authenticated: false, anon: false });
    });
  });

  describe('rides and requests saved before changelog 020', () => {
    it('still open and accept; a new request to an old ride needs the rider’s own pins', async () => {
      const old = (await asCallerBeforePins(db, ids.cara, (tx) => tx.query(CREATE_PLAIN, CREATE_ARGS()))).rows[0].id;
      const oldRequest = (
        await asCallerBeforePins(db, ids.alice, (tx) => tx.query(...REQUEST_APPS.plain(randomUUID(), old)))
      ).rows[0];

      const mine = (await h.call(ids.cara, 'SELECT * FROM public.get_my_ride($1)', [old])).rows[0];
      assert.equal(mine.origin, 'Borivali East');
      assert.equal(await h.respond(oldRequest.request_id), 'accepted');
      const [seat] = await h.owner('SELECT * FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [old, ids.alice]);
      assert.deepEqual(h.points(seat), [null, null], 'no coordinates are made up from place names');

      // A retry of the old request returns it without adding pins.
      const key = (await h.owner('SELECT client_request_id FROM public.ride_requests WHERE id = $1', [oldRequest.request_id]))[0].client_request_id;
      assert.equal((await h.request(ids.alice, old, { key })).request_id, oldRequest.request_id);

      assert.equal(await sqlStateOf(h.request(ids.amy, old, { app: 'plain' })), 'VRG01');
      const amy = await h.request(ids.amy, old, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      const [row] = await h.owner('SELECT * FROM public.ride_requests WHERE id = $1', [amy.request_id]);
      assert.deepEqual(h.points(row), [PICKUP.amy, DROPOFF.amy]);
      const [ride] = await h.owner('SELECT * FROM public.rides WHERE id = $1', [old]);
      assert.deepEqual(h.points(ride), [null, null], 'the old ride itself gets no pins');
    });
  });

  describe('account deletion', () => {
    it('cancels a pending request and clears its pins, and clears the pins of decided requests', async () => {
      const ride = await h.createRide();
      const other = await h.createRide();
      const rejected = await h.request(ids.dev, other, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      assert.equal(await h.respond(rejected.request_id, false), 'rejected');
      const pending = await h.request(ids.dev, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      assert.equal((await h.call(ids.dev, 'SELECT public.delete_my_account() AS s')).rows[0].s, 'deleted');
      const rows = await h.owner('SELECT id, status, origin_lat, origin_lng, destination_lat, destination_lng FROM public.ride_requests WHERE user_id = $1 ORDER BY status', [ids.dev]);
      assert.deepEqual(
        rows.map((r) => [r.id, r.status, ...h.points(r)]),
        [
          [pending.request_id, 'cancelled', null, null],
          [rejected.request_id, 'rejected', null, null],
        ],
      );
    });
  });

  describe('Book a cab on a new ride', () => {
    it('has exact places for the ride and every accepted rider', async () => {
      const ride = await h.createRide();
      for (const rider of ['alice', 'amy', 'bob']) {
        const req = await h.request(ids[rider], ride, { pickup: PICKUP[rider], dropoff: DROPOFF[rider] });
        assert.equal(await h.respond(req.request_id), 'accepted');
      }
      const rows = (await h.call(ids.cara, 'SELECT * FROM public.get_ride_cab_locations($1)', [ride])).rows;
      assert.deepEqual(
        rows.map((r) => [r.display_name ?? r.place_kind, [r.pickup_lat, r.pickup_lng], [r.dropoff_lat, r.dropoff_lng]]),
        [
          [rows[0].place_kind, START, END],
          ['Alice Iyer', PICKUP.alice, DROPOFF.alice],
          ['Amy Das', PICKUP.amy, DROPOFF.amy],
          ['Bob Mehta', PICKUP.bob, DROPOFF.bob],
        ],
      );
    });
  });
});
