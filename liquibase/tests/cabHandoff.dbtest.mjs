// Changelog 019 (VROAM-22): help the ride creator book a cab and copy exact locations. Checks
// get_ride_cab_locations for every role and ride status, leaving and removal, pins set before
// the new notice (the VROAM-18 app), requests from older app versions, partial pins, how the
// flag is carried to a rider's seat, direct table reads, and the apply/rollback/re-apply round
// trip. Run with `npm run test:db` (no Docker; see harness.mjs).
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
const vroam22 = changesets.filter((cs) => cs.file.endsWith('019-cab-handoff.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a', // accepted rider
  amy: '00000000-0000-4000-8000-0000000000a2', // accepted rider
  bob: '00000000-0000-4000-8000-00000000000b', // pending requester
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  olga: '00000000-0000-4000-8000-0000000000aa', // outsider: other community
  a: '40000000-0000-4000-8000-00000000000a',
  b: '40000000-0000-4000-8000-00000000000b',
};
const NAMES = { [ids.cara]: 'Cara Shah', [ids.alice]: 'Alice Iyer', [ids.amy]: 'Amy Das', [ids.bob]: 'Bob Mehta', [ids.dave]: 'Dave Rao' };
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
// Made-up points around Mumbai.
const START = [19.2289, 72.857208];
const END = [19.022978, 72.856978];
const PICKUP = { alice: [19.2041, 72.8514], amy: [19.1868, 72.8486], bob: [19.1702, 72.8491], dave: [19.1601, 72.8477] };
const DROPOFF = { alice: [19.0176, 72.8562], amy: [19.0402, 72.8615], bob: [19.0333, 72.8444], dave: [19.0288, 72.8501] };

async function freshDatabase() {
  const db = await createDatabase();
  await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
  await applyChangesets(db, changesets);
  const people = Object.entries({ ...NAMES, [ids.admin]: 'Admin', [ids.olga]: 'Olga' });
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ${people.map(([id]) => `('${id}')`).join(', ')};
    INSERT INTO public.profiles (id, display_name) VALUES ${people.map(([id, name]) => `('${id}', '${name}')`).join(', ')};
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.b}', 'Beta', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.amy}', 'active'), ('${ids.a}', '${ids.bob}', 'active'),
      ('${ids.a}', '${ids.dave}', 'active'), ('${ids.b}', '${ids.olga}', 'active');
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

  /**
   * A seat request from each app version:
   *   'cab'    this app: the pin notice says the creator may copy the pin or open it in a cab app
   *   'shared' the VROAM-18 app: the sharing notice only
   *   'pins'   the VROAM-17 app: pins without any notice
   *   'plain'  older apps: place names only
   * Since changelog 020 every new request needs both pins, so beforePins saves the request as
   * it could be saved before then (the 'plain' app's requests already in the database).
   */
  const request = async (rider, ride, { app = 'cab', pickup = PICKUP.alice, dropoff = DROPOFF.alice, share = true, cab = true, key = randomUUID(), origin = 'Kandivali', destination = 'Dadar', beforePins = false } = {}) => {
    const pins = [pickup?.[0] ?? null, pickup?.[1] ?? null, dropoff?.[0] ?? null, dropoff?.[1] ?? null];
    const sql = {
      cab: ['SELECT * FROM public.request_to_join_with_cab_notice($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [key, ride, origin, destination, ...pins, share, cab]],
      shared: ['SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [key, ride, origin, destination, ...pins, share]],
      pins: ['SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [key, ride, origin, destination, ...pins]],
      plain: ['SELECT * FROM public.request_to_join($1, $2, $3, $4)', [key, ride, origin, destination]],
    }[app];
    if (beforePins) return (await asCallerBeforePins(db, rider, (tx) => tx.query(...sql))).rows[0];
    return (await call(rider, ...sql)).rows[0];
  };
  const respond = (requestId, accept) => scalar(ids.cara, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const join = async (rider, ride, options) => {
    const req = await request(rider, ride, options);
    assert.equal(await respond(req.request_id, true), 'accepted');
    return req;
  };
  const rows = async (userId, ride) =>
    (await call(userId, 'SELECT * FROM public.get_ride_cab_locations($1)', [ride])).rows.map((r) => ({
      ...r,
      pickupPoint: r.pickup_lat === null ? null : [r.pickup_lat, r.pickup_lng],
      dropoffPoint: r.dropoff_lat === null ? null : [r.dropoff_lat, r.dropoff_lng],
    }));
  /** label -> [pickup point, drop-off point]; the ride row is labelled 'ride'. */
  const view = async (userId, ride) =>
    Object.fromEntries((await rows(userId, ride)).map((r) => [r.display_name ?? r.place_kind, [r.pickupPoint, r.dropoffPoint]]));
  const seatOf = async (ride, userId) =>
    (await owner('SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2 AND status = $3', [ride, userId, 'active']))[0].id;
  const requestFlag = async (requestId) =>
    (await owner('SELECT share_notice_shown, cab_notice_shown FROM public.ride_requests WHERE id = $1', [requestId]))[0];

  return { call, scalar, owner, asRole, createRide, request, respond, join, rows, view, seatOf, requestFlag };
}

describe('changelog 019 round trip', () => {
  it('applies, rolls back and re-applies', async () => {
    const db = await createDatabase();
    try {
      assert.deepEqual(
        vroam22.map((cs) => cs.id),
        ['vroam:066-cab-notice-flag', 'vroam:067-request-with-cab-notice', 'vroam:068-get-ride-cab-locations'],
      );
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND column_name = 'cab_notice_shown') AS columns,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'ride_members_copy_share_notice_for_cab') AS triggers,
            (SELECT count(*)::int FROM pg_proc WHERE proname IN ('copy_request_cab_notice_to_member',
               'request_to_join_with_cab_notice', 'get_ride_cab_locations')) AS functions,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'ride_members_copy_share_notice') AS earlier_trigger,
            has_column_privilege('authenticated', 'public.ride_requests', 'status', 'SELECT') AS status_select`)
        ).rows[0];
      const applied = { columns: 2, triggers: 1, functions: 3, earlier_trigger: 1, status_select: true };
      await applyChangesets(db, changesets);
      assert.deepEqual(await state(), applied);
      await rollbackChangesets(db, vroam22);
      assert.deepEqual(await state(), { columns: 0, triggers: 0, functions: 0, earlier_trigger: 1, status_select: true });
      await applyChangesets(db, vroam22);
      assert.deepEqual(await state(), applied);
    } finally {
      await db.close();
    }
  });

  it('starts every existing request and seat without the new notice', async () => {
    const db = await createDatabase();
    try {
      await db.exec(SUPABASE_AUTH_SIGN_IN_TABLES);
      const before019 = changesets.filter((cs) => !vroam22.includes(cs));
      await applyChangesets(db, before019);
      const people = Object.entries({ ...NAMES, [ids.admin]: 'Admin' });
      await db.exec(`
        INSERT INTO auth.users (id) VALUES ${people.map(([id]) => `('${id}')`).join(', ')};
        INSERT INTO public.profiles (id, display_name) VALUES ${people.map(([id, name]) => `('${id}', '${name}')`).join(', ')};
        INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
          ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
        INSERT INTO public.community_members (community_id, user_id, status) VALUES
          ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active');
      `);
      const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
      const ride = (
        await call(ids.cara, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
          randomUUID(), 'Borivali East', 'VJTI Campus', hoursFromNow(3), 4, 'cab', 'equal', null, null, [ids.a], ...START, ...END,
        ])
      ).rows[0].id;
      const req = (
        await call(ids.alice, 'SELECT * FROM public.request_to_join_with_shared_locations($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
          randomUUID(), ride, 'Kandivali', 'Dadar', ...PICKUP.alice, ...DROPOFF.alice, true,
        ])
      ).rows[0];
      await call(ids.cara, 'SELECT public.respond_to_join_request($1, true)', [req.request_id]);

      await applyChangesets(db, vroam22);
      const flags = (await db.query(`SELECT
          (SELECT bool_or(cab_notice_shown) FROM public.ride_requests) AS requests,
          (SELECT bool_or(cab_notice_shown) FROM public.ride_members) AS seats`)).rows[0];
      assert.deepEqual(flags, { requests: false, seats: false });
      const list = (await call(ids.cara, 'SELECT * FROM public.get_ride_cab_locations($1)', [ride])).rows;
      assert.deepEqual(list.map((r) => [r.display_name, r.pickup, r.pickup_lat, r.dropoff_lat]), [
        [null, 'Borivali East', START[0], END[0]],
        ['Alice Iyer', 'Kandivali', null, null],
      ]);
    } finally {
      await db.close();
    }
  });
});

describe('booking a cab (changelog 019)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  describe('who gets what on an open ride', () => {
    let ride;
    before(async () => {
      ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice, origin: 'Kandivali', destination: 'Dadar' });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy, origin: 'Malad', destination: 'Matunga' });
      const bob = await h.request(ids.bob, ride, { pickup: PICKUP.bob, dropoff: DROPOFF.bob, origin: 'Goregaon', destination: 'Sion' });
      assert.equal(bob.status, 'pending');
    });

    it('gives the creator the ride’s start and end, then accepted riders in joining order', async () => {
      const list = await h.rows(ids.cara, ride);
      assert.deepEqual(
        list.map((r) => [r.place_kind, r.display_name, r.pickup, r.dropoff, r.pickupPoint, r.dropoffPoint]),
        [
          ['ride', null, 'Borivali East', 'VJTI Campus', START, END],
          ['rider', 'Alice Iyer', 'Kandivali', 'Dadar', PICKUP.alice, DROPOFF.alice],
          ['rider', 'Amy Das', 'Malad', 'Matunga', PICKUP.amy, DROPOFF.amy],
        ],
      );
      assert.equal(list[0].entry_id, ride, 'the ride row is keyed by the ride');
      assert.equal(list[1].entry_id, await h.seatOf(ride, ids.alice), 'a rider row by the seat');
      assert.ok(!list.some((r) => r.display_name === 'Bob Mehta'), 'pending requesters are not listed');
      assert.ok(!list.some((r) => r.display_name === 'Cara Shah'), 'the creator is not listed as a rider');
    });

    it('gives an accepted rider, a pending requester, another member and an outsider nothing', async () => {
      for (const userId of [ids.alice, ids.amy, ids.bob, ids.dave, ids.olga]) {
        assert.deepEqual(await h.rows(userId, ride), [], userId);
      }
      assert.deepEqual(await h.rows(ids.cara, randomUUID()), [], 'unknown ride');
    });

    it('refuses anon and a signed-out caller', async () => {
      assert.equal(await sqlStateOf(h.asRole('anon', 'SELECT * FROM public.get_ride_cab_locations($1)', [ride])), '42501');
      assert.equal(await sqlStateOf(h.asRole('authenticated', 'SELECT * FROM public.get_ride_cab_locations($1)', [ride])), '28000');
      assert.equal(
        await sqlStateOf(h.asRole('anon', 'SELECT * FROM public.request_to_join_with_cab_notice($1, $2, $3, $4, null, null, null, null, true, true)', [randomUUID(), ride, 'x', 'y'])),
        '42501',
      );
      assert.equal(
        await sqlStateOf(h.asRole('authenticated', 'SELECT * FROM public.request_to_join_with_cab_notice($1, $2, $3, $4, null, null, null, null, true, true)', [randomUUID(), ride, 'x', 'y'])),
        '28000',
      );
    });

    it('keeps the new flag out of direct table reads and writes', async () => {
      for (const userId of [ids.cara, ids.alice, ids.bob]) {
        assert.equal(await sqlStateOf(h.call(userId, 'SELECT cab_notice_shown FROM public.ride_requests')), '42501', userId);
        assert.equal(
          await sqlStateOf(h.call(userId, 'UPDATE public.ride_members SET cab_notice_shown = true WHERE ride_id = $1', [ride])),
          '42501',
          userId,
        );
        assert.equal(
          await sqlStateOf(h.call(userId, 'UPDATE public.ride_requests SET cab_notice_shown = true WHERE ride_id = $1', [ride])),
          '42501',
          userId,
        );
      }
      assert.equal(await sqlStateOf(h.call(ids.alice, 'SELECT public.copy_request_cab_notice_to_member()')), '42501');
    });
  });

  describe('which pins can be copied or sent to a cab app', () => {
    it('only pins set with the new notice; older notices and apps get place names only', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { app: 'cab', pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { app: 'shared', pickup: PICKUP.amy, dropoff: DROPOFF.amy, origin: 'Malad', destination: 'Matunga' });
      await h.join(ids.bob, ride, { app: 'pins', pickup: PICKUP.bob, dropoff: DROPOFF.bob, origin: 'Goregaon', destination: 'Sion' });
      assert.deepEqual(await h.view(ids.cara, ride), {
        ride: [START, END],
        'Alice Iyer': [PICKUP.alice, DROPOFF.alice],
        'Amy Das': [null, null],
        'Bob Mehta': [null, null],
      });
      const names = (await h.rows(ids.cara, ride)).map((r) => [r.pickup, r.dropoff]);
      assert.deepEqual(names.slice(2), [['Malad', 'Matunga'], ['Goregaon', 'Sion']], 'place names can still be copied');

      // The creator's map (changeset 058) still shows the pins set with the sharing notice.
      const map = (await h.call(ids.cara, 'SELECT * FROM public.list_ride_rider_locations($1)', [ride])).rows;
      assert.deepEqual(
        map.map((r) => [r.display_name, r.pickup_lat]),
        [['Alice Iyer', PICKUP.alice[0]], ['Amy Das', PICKUP.amy[0]], ['Bob Mehta', null]],
      );
    });

    it('counts a request saved before changelog 020 from an app without pins as having no exact pin', async () => {
      const ride = await h.createRide();
      await h.join(ids.dave, ride, { app: 'plain', origin: 'Andheri', destination: 'Worli', beforePins: true });
      assert.deepEqual((await h.rows(ids.cara, ride)).slice(1).map((r) => [r.pickup, r.dropoff, r.pickupPoint, r.dropoffPoint]), [
        ['Andheri', 'Worli', null, null],
      ]);
    });

    it('never saves the new flag without the sharing notice', async () => {
      const ride = await h.createRide();
      const req = await h.request(ids.alice, ride, { share: false, cab: true });
      assert.deepEqual(await h.requestFlag(req.request_id), { share_notice_shown: false, cab_notice_shown: false });
      const noCab = await h.request(ids.amy, ride, { share: true, cab: false });
      assert.deepEqual(await h.requestFlag(noCab.request_id), { share_notice_shown: true, cab_notice_shown: false });
      await h.respond(req.request_id, true);
      await h.respond(noCab.request_id, true);
      assert.deepEqual(await h.view(ids.cara, ride), { ride: [START, END], 'Alice Iyer': [null, null], 'Amy Das': [null, null] });
    });

    it('keeps the flag a request was first sent with when it is retried', async () => {
      const ride = await h.createRide();
      const key = randomUUID();
      const first = await h.request(ids.alice, ride, { key, cab: false });
      const retry = await h.request(ids.alice, ride, { key, cab: true });
      assert.equal(retry.request_id, first.request_id);
      assert.equal((await h.requestFlag(first.request_id)).cab_notice_shown, false);

      const key2 = randomUUID();
      const second = await h.request(ids.amy, ride, { key: key2, cab: true });
      await h.request(ids.amy, ride, { key: key2, cab: false });
      assert.equal((await h.requestFlag(second.request_id)).cab_notice_shown, true);
    });

    it('returns only the pins a rider set before changelog 020: a pickup pin alone, or a drop-off pin alone', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      // Before changelog 020 a rider could pin one place only; new requests need both.
      for (const table of ['ride_requests', 'ride_members']) {
        await h.owner(`UPDATE public.${table} SET destination_lat = NULL, destination_lng = NULL WHERE ride_id = $1 AND user_id = $2`, [ride, ids.alice]);
        await h.owner(`UPDATE public.${table} SET origin_lat = NULL, origin_lng = NULL WHERE ride_id = $1 AND user_id = $2`, [ride, ids.amy]);
      }
      assert.deepEqual(await h.view(ids.cara, ride), {
        ride: [START, END],
        'Alice Iyer': [PICKUP.alice, null],
        'Amy Das': [null, DROPOFF.amy],
      });
    });

    it('works out the seat’s flag itself, never from the insert', async () => {
      const ride = await h.createRide();
      const req = await h.request(ids.alice, ride, { app: 'shared' });
      await h.owner(`UPDATE public.ride_requests SET status = 'accepted', responded_at = now() WHERE id = $1`, [req.request_id]);
      await h.owner(
        `INSERT INTO public.ride_members (ride_id, user_id, origin, destination, cab_notice_shown, share_notice_shown)
         VALUES ($1, $2, 'Kandivali', 'Dadar', true, true)`,
        [ride, ids.alice],
      );
      const seat = (await h.owner('SELECT cab_notice_shown FROM public.ride_members WHERE ride_id = $1 AND user_id = $2', [ride, ids.alice]))[0];
      assert.equal(seat.cab_notice_shown, false);
    });
  });

  describe('ride status', () => {
    it('lists places while the ride is open, locked or in progress', async () => {
      const ride = await h.createRide(ids.cara, 3);
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      assert.equal((await h.rows(ids.cara, ride)).length, 2, 'open');
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      assert.equal((await h.owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status, 'locked');
      const expected = { ride: [START, END], 'Alice Iyer': [PICKUP.alice, DROPOFF.alice], 'Amy Das': [PICKUP.amy, DROPOFF.amy] };
      assert.deepEqual(await h.view(ids.cara, ride), expected);
      assert.equal(await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
      assert.deepEqual(await h.view(ids.cara, ride), expected);
      for (const userId of [ids.alice, ids.amy]) assert.deepEqual(await h.rows(userId, ride), [], userId);
    });

    it('lists nothing once the ride is awaiting settlement, completed or cancelled', async () => {
      const settling = await h.createRide();
      await h.join(ids.alice, settling, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [settling]);
      assert.equal(await h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, 60000)', [settling]), 'finalized');

      const cancelled = await h.createRide();
      await h.join(ids.alice, cancelled, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.call(ids.cara, 'SELECT public.cancel_ride($1)', [cancelled]);

      const completed = await h.createRide();
      await h.join(ids.alice, completed, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.owner(`UPDATE public.rides SET status = 'completed', started_at = now(), completed_at = now() WHERE id = $1`, [completed]);

      for (const [ride, status] of [[settling, 'awaiting_settlement'], [cancelled, 'cancelled'], [completed, 'completed']]) {
        assert.equal((await h.owner('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status, status);
        assert.deepEqual(await h.rows(ids.cara, ride), [], status);
      }
    });
  });

  describe('leaving and removal', () => {
    it('drops a rider who leaves or is removed from the next load', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride, { pickup: PICKUP.alice, dropoff: DROPOFF.alice });
      await h.join(ids.amy, ride, { pickup: PICKUP.amy, dropoff: DROPOFF.amy });
      await h.join(ids.dave, ride, { pickup: PICKUP.dave, dropoff: DROPOFF.dave });
      assert.equal((await h.rows(ids.cara, ride)).length, 4);

      await h.call(ids.alice, 'SELECT public.leave_ride($1)', [ride]);
      await h.call(ids.cara, 'SELECT public.remove_ride_member($1)', [await h.seatOf(ride, ids.amy)]);
      assert.deepEqual(await h.view(ids.cara, ride), { ride: [START, END], 'Dave Rao': [PICKUP.dave, DROPOFF.dave] });
      const everything = JSON.stringify(await h.rows(ids.cara, ride));
      for (const value of [...PICKUP.alice, ...DROPOFF.alice, ...PICKUP.amy, ...DROPOFF.amy].map(String)) {
        assert.ok(!everything.includes(value), value);
      }
    });
  });
});
