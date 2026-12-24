// Changelog 017 (VROAM-18): riders' pins for the ride creator and fellow riders. Checks every
// role through list_ride_rider_locations and through direct table reads, every ride status,
// leaving/removal/withdrawal/rejection, pins set without the sharing notice (older app
// versions and pins from before this change), partial pins, account deletion, and the
// apply/rollback/re-apply round trip. Run with `npm run test:db` (no Docker; see harness.mjs).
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
const vroam18 = changesets.filter((cs) => cs.file.endsWith('017-rider-pins.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // accepted rider
  amy: '00000000-0000-4000-8000-0000000000a2', // accepted rider
  bob: '00000000-0000-4000-8000-00000000000b', // pending requester
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  olga: '00000000-0000-4000-8000-0000000000aa', // outsider: other community
  eve: '00000000-0000-4000-8000-00000000000e', // deletes her account
  a: '40000000-0000-4000-8000-00000000000a',
  b: '40000000-0000-4000-8000-00000000000b',
};
const NAMES = { [ids.cara]: 'Cara Shah', [ids.alice]: 'Alice Iyer', [ids.amy]: 'Amy Das', [ids.bob]: 'Bob Mehta' };
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
// Made-up points around Mumbai.
const START = [19.2289, 72.857208];
const END = [19.022978, 72.856978];
const PICKUP = { alice: [19.2041, 72.8514], amy: [19.1868, 72.8486], bob: [19.1702, 72.8491] };
const DROPOFF = { alice: [19.0176, 72.8562], amy: [19.0402, 72.8615], bob: [19.0333, 72.8444] };

async function freshDatabase() {
  const db = await createDatabase();
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, changesets);
  const people = Object.entries({ ...NAMES, [ids.admin]: 'Admin', [ids.dave]: 'Dave Rao', [ids.olga]: 'Olga', [ids.eve]: 'Eve' });
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${people.map(([id]) => `('${id}')`).join(', ')};
    INSERT INTO public.profiles (id, display_name) VALUES ${people.map(([id, name]) => `('${id}', '${name}')`).join(', ')};
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.b}', 'Beta', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.amy}', 'active'), ('${ids.a}', '${ids.bob}', 'active'),
      ('${ids.a}', '${ids.dave}', 'active'), ('${ids.a}', '${ids.eve}', 'active'),
      ('${ids.b}', '${ids.olga}', 'active');
  `);
  return db;
}

function helpers(db) {
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const owner = async (sql, params) => (await db.query(sql, params)).rows;
  const asRole = (role, sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL ROLE ${role}`);
      return (await tx.query(sql, params)).rows;
    });

  const createRide = (creator = ids.cara, seats = 4) =>
    scalar(
      creator,
      'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
      [randomUUID(), 'Borivali East', 'VJTI Campus', hoursFromNow(3), seats, 'cab', 'equal', 'Gate 1', null, [ids.a], ...START, ...END],
    );

  /** A seat request with the sharing notice (the VROAM-18 app), or without it (older apps). */
  const request = async (rider, ride, { pickup = PICKUP.alice, dropoff = DROPOFF.alice, notice = true, legacy = false, key = randomUUID(), origin = 'Kandivali', destination = 'Dadar' } = {}) => {
    const pins = [pickup?.[0] ?? null, pickup?.[1] ?? null, dropoff?.[0] ?? null, dropoff?.[1] ?? null];
    const result = legacy
      ? await call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, ride, origin, destination, ...pins])
      : await call(rider, 'SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [key, ride, origin, destination, ...pins, notice]);
    return result.rows[0];
  };
  const respond = (requestId, accept) => scalar(ids.cara, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const join = async (rider, ride, options) => {
    const req = await request(rider, ride, options);
    assert.equal(await respond(req.request_id, true), 'accepted');
    return req;
  };
  const rows = async (userId, ride) =>
    (await call(userId, 'SELECT * FROM public.list_ride_rider_locations($1)', [ride])).rows.map((r) => ({
      ...r,
      pickupPoint: r.pickup_lat === null ? null : [r.pickup_lat, r.pickup_lng],
      dropoffPoint: r.dropoff_lat === null ? null : [r.dropoff_lat, r.dropoff_lng],
    }));
  /** name -> [status, pickup point, drop-off point] for compact assertions. */
  const view = async (userId, ride) =>
    Object.fromEntries((await rows(userId, ride)).map((r) => [r.display_name, [r.seat_status, r.pickupPoint, r.dropoffPoint]]));
  const seatOf = async (ride, userId) =>
    (await owner('SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2 AND status = $3', [ride, userId, 'active']))[0].id;

  return { db, call, scalar, owner, asRole, createRide, request, respond, join, rows, view, seatOf };
}

describe('changelog 017 round trip', () => {
  it('applies, rolls back (restoring full ride_requests reads), and re-applies', async () => {
    const db = await createDatabase();
    try {
      assert.deepEqual(
        vroam18.map((cs) => cs.id),
        [
          'vroam:055-pin-share-notice',
          'vroam:056-ride-request-column-privileges',
          'vroam:057-request-with-shared-locations',
          'vroam:058-list-ride-rider-locations',
        ],
      );
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND column_name = 'share_notice_shown') AS columns,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'ride_members_copy_share_notice') AS triggers,
            (SELECT count(*)::int FROM pg_proc WHERE proname IN ('copy_request_share_notice_to_member',
               'request_to_join_with_shared_locations', 'list_ride_rider_locations')) AS functions,
            has_table_privilege('authenticated', 'public.ride_requests', 'SELECT') AS table_select,
            has_column_privilege('authenticated', 'public.ride_requests', 'origin_lat', 'SELECT') AS pin_select,
            has_column_privilege('authenticated', 'public.ride_requests', 'status', 'SELECT') AS status_select`)
        ).rows[0];
      const applied = { columns: 2, triggers: 1, functions: 3, table_select: false, pin_select: false, status_select: true };
      await applyChangesets(db, changesets);
      assert.deepEqual(await state(), applied);
      await rollbackChangesets(db, vroam18);
      assert.deepEqual(await state(), { columns: 0, triggers: 0, functions: 0, table_select: true, pin_select: true, status_select: true });
      await applyChangesets(db, vroam18);
      assert.deepEqual(await state(), applied);
    } finally {
      await db.close();
    }
  });
});

describe('riders’ pins (changelog 017)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  describe('who sees what on an open ride', () => {
    let ride;
    let bobRequest;
    before(async () => {
      ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice, origin: 'Kandivali', destination: 'Dadar' });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy, origin: 'Malad', destination: 'Matunga' });
      bobRequest = await h.request(ids.bob, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob, origin: 'Goregaon', destination: 'Sion' });
      assert.equal(bobRequest.status, 'pending');
    });

    it('gives the creator accepted riders, then pending requesters, with both pins', async () => {
      const list = await h.rows(ids.cara, ride);
      assert.deepEqual(
        list.map((r) => [r.display_name, r.seat_status, r.is_me, r.pickup, r.dropoff, r.pickupPoint, r.dropoffPoint]),
        [
          ['Alice Iyer', 'accepted', false, 'Kandivali', 'Dadar', PICKUP.alice, DROPOFF.alice],
          ['Amy Das', 'accepted', false, 'Malad', 'Matunga', PICKUP.amy, DROPOFF.amy],
          ['Bob Mehta', 'pending', false, 'Goregaon', 'Sion', PICKUP.bob, DROPOFF.bob],
        ],
      );
      assert.equal(list[2].entry_id, bobRequest.request_id, 'a pending row is keyed by its request');
      assert.equal(list[0].entry_id, await h.seatOf(ride, ids.alice), 'an accepted row by its seat');
      assert.ok(!list.some((r) => r.display_name === 'Cara Shah'), 'the creator is never listed');
    });

    it('gives an accepted rider fellow riders’ pickups and only the names of their drop-offs', async () => {
      const list = await h.rows(ids.alice, ride);
      assert.deepEqual(
        list.map((r) => [r.display_name, r.is_me, r.pickup, r.dropoff, r.pickupPoint, r.dropoffPoint]),
        [
          ['Alice Iyer', true, 'Kandivali', 'Dadar', PICKUP.alice, DROPOFF.alice],
          ['Amy Das', false, 'Malad', 'Matunga', PICKUP.amy, null],
        ],
      );
    });

    it('gives a pending requester only their own pins, and everyone else nothing', async () => {
      assert.deepEqual(await h.view(ids.bob, ride), { 'Bob Mehta': ['pending', PICKUP.bob, DROPOFF.bob] });
      assert.equal((await h.rows(ids.bob, ride))[0].is_me, true);
      for (const userId of [ids.dave, ids.olga]) assert.deepEqual(await h.rows(userId, ride), [], userId);
      assert.deepEqual(await h.rows(ids.dave, randomUUID()), [], 'unknown ride');
      assert.equal(await sqlStateOf(h.asRole('anon', 'SELECT * FROM public.list_ride_rider_locations($1)', [ride])), '42501');
      assert.equal(await sqlStateOf(h.asRole('authenticated', 'SELECT * FROM public.list_ride_rider_locations($1)', [ride])), '28000');
    });

    it('keeps coordinates out of every direct table read', async () => {
      for (const userId of [ids.cara, ids.alice, ids.bob, ids.dave]) {
        for (const sql of [
          'SELECT origin_lat FROM public.ride_requests',
          'SELECT destination_lng FROM public.ride_requests',
          'SELECT share_notice_shown FROM public.ride_requests',
          'SELECT * FROM public.ride_requests',
        ]) {
          assert.equal(await sqlStateOf(h.call(userId, sql)), '42501', `${userId}: ${sql}`);
        }
      }
      // The columns the app's older reads could use still work, under the same row policies.
      const requestRows = async (userId) =>
        (await h.call(userId, 'SELECT user_id, origin, status FROM public.ride_requests WHERE ride_id = $1 ORDER BY user_id', [ride])).rows;
      assert.equal((await requestRows(ids.cara)).length, 3);
      assert.deepEqual((await requestRows(ids.bob)).map((r) => r.user_id), [ids.bob]);
      assert.deepEqual((await requestRows(ids.alice)).map((r) => r.user_id), [ids.alice]);
      assert.deepEqual(await requestRows(ids.dave), []);
      // ride_members and rides: own rows only, as before.
      const seats = async (userId) =>
        (await h.call(userId, 'SELECT user_id, destination_lat FROM public.ride_members WHERE ride_id = $1', [ride])).rows;
      assert.deepEqual((await seats(ids.alice)).map((r) => r.user_id), [ids.alice]);
      assert.deepEqual(await seats(ids.bob), []);
      assert.deepEqual(await seats(ids.cara).then((r) => r.map((x) => x.user_id)), [ids.cara]);
      for (const userId of [ids.alice, ids.bob, ids.dave]) {
        assert.equal(await h.scalar(userId, 'SELECT count(*)::int FROM public.rides WHERE id = $1', [ride]), 0, userId);
      }
    });

    it('never lets a fellow rider get another rider’s drop-off coordinates', async () => {
      const amyDropoff = DROPOFF.amy.map(String);
      const everything = JSON.stringify([
        await h.rows(ids.alice, ride),
        (await h.call(ids.alice, 'SELECT * FROM public.get_ride_locations($1)', [ride])).rows,
        (await h.call(ids.alice, 'SELECT * FROM public.ride_members')).rows,
        (await h.call(ids.alice, 'SELECT id, ride_id, user_id, origin, destination, status FROM public.ride_requests')).rows,
      ]);
      for (const value of amyDropoff) assert.ok(!everything.includes(value), value);
      // Only these client functions return coordinates at all.
      const withCoordinates = (
        await h.owner(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
            AND pg_get_function_result(p.oid) ~ '[ (_](lat|lng) ' ORDER BY 1`)
      ).map((r) => r.proname);
      // get_ride_cab_locations (changelog 019) is for the ride's creator only; see cabHandoff.dbtest.mjs.
      assert.deepEqual(withCoordinates, ['get_ride_cab_locations', 'get_ride_locations', 'list_popular_places', 'list_ride_rider_locations']);
    });
  });

  describe('ride status', () => {
    it('keeps pins visible when the last seat fills and when the ride starts', async () => {
      const ride = await h.createRide(ids.cara, 3);
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      assert.equal((await h.owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status, 'locked');
      const expectCreator = { 'Alice Iyer': ['accepted', PICKUP.alice, DROPOFF.alice], 'Amy Das': ['accepted', PICKUP.amy, DROPOFF.amy] };
      const expectAmy = { 'Amy Das': ['accepted', PICKUP.amy, DROPOFF.amy], 'Alice Iyer': ['accepted', PICKUP.alice, null] };
      assert.deepEqual(await h.view(ids.cara, ride), expectCreator);
      assert.deepEqual(await h.view(ids.amy, ride), expectAmy);
      assert.equal(await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
      assert.deepEqual(await h.view(ids.cara, ride), expectCreator);
      assert.deepEqual(await h.view(ids.amy, ride), expectAmy);
    });

    it('hides other people’s pins once the ride is awaiting settlement, completed or cancelled', async () => {
      const settling = await h.createRide();
      await h.join(ids.alice, settling, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, settling, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [settling]);
      assert.equal(await h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, 60000)', [settling]), 'finalized');

      const cancelled = await h.createRide();
      await h.join(ids.alice, cancelled, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, cancelled, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      await h.request(ids.bob, cancelled, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      await h.call(ids.cara, 'SELECT public.cancel_ride($1)', [cancelled]);

      // Completion through settlement is covered elsewhere; here only the status matters.
      const completed = await h.createRide();
      await h.join(ids.alice, completed, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, completed, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      await h.owner(`UPDATE public.rides SET status = 'completed', started_at = now(), completed_at = now() WHERE id = $1`, [completed]);

      for (const [ride, status] of [[settling, 'awaiting_settlement'], [cancelled, 'cancelled'], [completed, 'completed']]) {
        assert.equal((await h.owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status, status);
        const creator = await h.rows(ids.cara, ride);
        assert.ok(creator.length >= 2, status);
        assert.ok(creator.every((r) => r.pickupPoint === null && r.dropoffPoint === null), `creator, ${status}`);
        assert.ok(creator.every((r) => r.pickup && r.dropoff), 'place names stay');
        assert.deepEqual(await h.view(ids.alice, ride), {
          'Alice Iyer': ['accepted', PICKUP.alice, DROPOFF.alice],
          'Amy Das': ['accepted', null, null],
        }, `rider, ${status}: own pins only`);
      }
    });
  });

  describe('leaving, removal, withdrawal and rejection', () => {
    it('hides that person from everyone at once and takes away their view of others', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      const bob = await h.request(ids.bob, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      const dave = await h.request(ids.dave, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      assert.equal(Object.keys(await h.view(ids.cara, ride)).length, 4);

      await h.call(ids.bob, 'SELECT public.withdraw_join_request($1)', [bob.request_id]);
      assert.equal(await h.respond(dave.request_id, false), 'rejected');
      await h.call(ids.alice, 'SELECT public.leave_ride($1)', [ride]);
      await h.call(ids.cara, 'SELECT public.remove_ride_member($1)', [await h.seatOf(ride, ids.amy)]);

      assert.deepEqual(await h.rows(ids.cara, ride), []);
      for (const userId of [ids.alice, ids.amy, ids.bob, ids.dave]) {
        assert.deepEqual(await h.rows(userId, ride), [], userId);
      }
      // Their own pins stay theirs (VROAM-17's get_ride_locations).
      const alice = (await h.call(ids.alice, 'SELECT * FROM public.get_ride_locations($1)', [ride])).rows[0];
      assert.deepEqual([alice.my_pickup_lat, alice.my_pickup_lng], PICKUP.alice);
      assert.equal(alice.origin_lat, null);
    });

    it('drops a leaving rider from a fellow rider’s list', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      assert.deepEqual(Object.keys(await h.view(ids.alice, ride)), ['Alice Iyer', 'Amy Das']);
      await h.call(ids.amy, 'SELECT public.leave_ride($1)', [ride]);
      assert.deepEqual(Object.keys(await h.view(ids.alice, ride)), ['Alice Iyer']);
    });
  });

  describe('pins set without the sharing notice', () => {
    it('shares nothing from an older app version, before or after acceptance', async () => {
      const ride = await h.createRide();
      const old = await h.request(ids.bob, ride, { legacy: true, pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      assert.equal(old.status, 'pending', 'the older function still works');
      assert.deepEqual(await h.view(ids.cara, ride), { 'Bob Mehta': ['pending', null, null] });
      assert.deepEqual(await h.view(ids.bob, ride), { 'Bob Mehta': ['pending', PICKUP.bob, DROPOFF.bob] }, 'own pins');

      assert.equal(await h.respond(old.request_id, true), 'accepted');
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      assert.deepEqual(await h.view(ids.cara, ride), {
        'Bob Mehta': ['accepted', null, null],
        'Alice Iyer': ['accepted', PICKUP.alice, DROPOFF.alice],
      });
      assert.deepEqual(await h.view(ids.alice, ride), {
        'Alice Iyer': ['accepted', PICKUP.alice, DROPOFF.alice],
        'Bob Mehta': ['accepted', null, null],
      });
      const [seat] = await h.owner('SELECT share_notice_shown, origin_lat FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [ride, ids.bob]);
      assert.equal(seat.share_notice_shown, false);
      assert.equal(Number(seat.origin_lat), PICKUP.bob[0], 'the pin itself is kept for its owner');
    });

    it('treats pins from before this change and an explicit “not shown” as private', async () => {
      const ride = await h.createRide();
      const req = await h.request(ids.alice, ride, { notice: false });
      assert.deepEqual(await h.view(ids.cara, ride), { 'Alice Iyer': ['pending', null, null] });
      // A retry with the same key and the notice doesn't change the stored answer.
      const key = randomUUID();
      const amy = await h.request(ids.amy, ride, { key, notice: false, pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      assert.equal((await h.request(ids.amy, ride, { key, notice: true, pickup: PICKUP.amy, dropoff: DROPOFF.amy })).request_id, amy.request_id);
      assert.deepEqual((await h.view(ids.cara, ride))['Amy Das'], ['pending', null, null]);
      // Rows from before 017 have the column default.
      const [row] = await h.owner('SELECT share_notice_shown FROM public.ride_requests WHERE id = $1', [req.request_id]);
      assert.equal(row.share_notice_shown, false);
      const defaults = await h.owner(`SELECT column_default FROM information_schema.columns
        WHERE table_name IN ('ride_requests', 'ride_members') AND column_name = 'share_notice_shown'`);
      assert.deepEqual(defaults.map((d) => d.column_default), ['false', 'false']);
    });

    it('derives a seat’s flag from the accepted request only, never from the insert', async () => {
      const ride = await h.createRide();
      await h.owner(
        `INSERT INTO public.ride_members (ride_id, user_id, origin, destination, origin_lat, origin_lng, share_notice_shown)
         VALUES ($1, $2, 'Kandivali', 'Dadar', 19.2, 72.85, true)`,
        [ride, ids.dave],
      );
      const [seat] = await h.owner('SELECT share_notice_shown FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [ride, ids.dave]);
      assert.equal(seat.share_notice_shown, false);
      const [creatorSeat] = await h.owner('SELECT share_notice_shown FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [ride, ids.cara]);
      assert.equal(creatorSeat.share_notice_shown, false);
    });
  });

  describe('partial and shared pins', () => {
    it('handles riders with both pins, one pin and no pins (saved before changelog 020), and two riders at the same pickup', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      // Before changelog 020 a rider could pin one place only, or none; new requests need both.
      for (const table of ['ride_requests', 'ride_members']) {
        await h.owner(`UPDATE public.${table} SET destination_lat = NULL, destination_lng = NULL WHERE ride_id = $1 AND user_id = $2`, [ride, ids.alice]);
      }
      await h.join(ids.amy, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.amy });
      const none = (
        await asCallerBeforePins(h.db, ids.bob, (tx) =>
          tx.query('SELECT * FROM public.request_to_join($1, $2, $3, $4)', [randomUUID(), ride, 'Goregaon', 'Sion']),
        )
      ).rows[0];
      assert.deepEqual(await h.view(ids.cara, ride), {
        'Alice Iyer': ['accepted', PICKUP.alice, null],
        'Amy Das': ['accepted', PICKUP.alice, DROPOFF.amy],
        'Bob Mehta': ['pending', null, null],
      });
      assert.deepEqual(await h.view(ids.amy, ride), {
        'Amy Das': ['accepted', PICKUP.alice, DROPOFF.amy],
        'Alice Iyer': ['accepted', PICKUP.alice, null],
      });
      const bobRow = (await h.rows(ids.cara, ride)).find((r) => r.entry_id === none.request_id);
      assert.deepEqual([bobRow.pickup, bobRow.dropoff], ['Goregaon', 'Sion']);
    });
  });

  describe('account deletion', () => {
    it('still clears every pin, and the deleted user’s request shows no coordinates', async () => {
      const ride = await h.createRide();
      const req = await h.request(ids.eve, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob });
      await h.call(ids.eve, 'SELECT public.withdraw_join_request($1)', [req.request_id]);
      assert.equal(await h.scalar(ids.eve, 'SELECT public.delete_my_account()'), 'deleted');
      const [row] = await h.owner(
        'SELECT origin_lat, origin_lng, destination_lat, destination_lng FROM public.ride_requests WHERE id = $1',
        [req.request_id],
      );
      assert.ok(Object.values(row).every((v) => v === null));
    });
  });
});
