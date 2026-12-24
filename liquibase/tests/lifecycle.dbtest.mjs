// Changelog 008 (Task 07): ride lobby and lifecycle — full-ride locking, early start, leave,
// removal, cancellation, notifications, idempotent retries and timestamp constraints, with
// separate users. Run with `npm run test:db` (no Docker; see harness.mjs). Concurrent
// start-vs-accept on a real server is in concurrency.pgtest.mjs (`npm run test:db:pg`).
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
const task07 = changesets.filter((cs) => cs.file.endsWith('008-ride-lifecycle.sql'));
const LIFECYCLE_FUNCTIONS = [
  'start_ride',
  'leave_ride',
  'remove_ride_member',
  'cancel_ride',
  'list_ride_members',
  'get_my_ride_membership',
];

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  eve: '00000000-0000-4000-8000-00000000000e', // no community
  a: '40000000-0000-4000-8000-00000000000a',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('changelog 008 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const fnSource = async (name) =>
    (await db.query('SELECT prosrc FROM pg_proc WHERE proname = $1', [name])).rows.map((r) => r.prosrc);

  it('applies, rolls back 008 (restoring the 007 join functions), and re-applies', async () => {
    assert.deepEqual(
      task07.map((cs) => cs.id),
      [
        'vroam:026-ride-lifecycle-functions',
        'vroam:027-request-to-join-locked-and-removed',
        'vroam:028-respond-to-join-request-locks-full-rides',
        'vroam:029-feed-lists-locked-rides',
      ],
    );
    await applyChangesets(db, changesets);
    assert.match((await fnSource('respond_to_join_request'))[0], /status = 'locked'/);

    await rollbackChangesets(db, task07);
    const fns = await db.query('SELECT proname FROM pg_proc WHERE proname = ANY($1)', [LIFECYCLE_FUNCTIONS]);
    assert.equal(fns.rows.length, 0);
    // Rollback lines can't be blank, so compare bodies without blank lines.
    const withoutBlankLines = (text) =>
      text
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '')
        .join('\n');
    const task06 = withoutBlankLines(changesets.find((cs) => cs.id === 'vroam:025-join-request-functions').sql);
    for (const name of ['request_to_join', 'respond_to_join_request']) {
      const [source] = await fnSource(name);
      assert.doesNotMatch(source, /VRQ11|locked/, `${name} still has the 008 body`);
      assert.ok(task06.includes(withoutBlankLines(source)), `${name} was not restored to the 007 body`);
    }
    const task04 = withoutBlankLines(changesets.find((cs) => cs.id === 'vroam:022-ride-discovery-functions').sql);
    const [feedSource] = await fnSource('list_community_rides');
    assert.doesNotMatch(feedSource, /locked/);
    assert.ok(task04.includes(withoutBlankLines(feedSource)), 'list_community_rides was not restored');
    const grants = await db.query(
      `SELECT has_function_privilege('authenticated', 'public.respond_to_join_request(uuid, boolean)', 'EXECUTE') AS auth,
              has_function_privilege('anon', 'public.respond_to_join_request(uuid, boolean)', 'EXECUTE') AS anon`,
    );
    assert.deepEqual(grants.rows[0], { auth: true, anon: false });

    await applyChangesets(db, task07);
  });
});

describe('ride lifecycle (changelog 008)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const call = (userId, sql, params) => as(userId, (tx) => tx.query(sql, params));
  const scalar = (userId, fn, arg) =>
    call(userId, `SELECT public.${fn}($1) AS s`, [arg]).then((r) => r.rows[0].s);

  const createRide = (userId, { seats = 4, departure = hoursFromNow(3) } = {}) =>
    call(userId, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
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
    ]).then((r) => r.rows[0].id);
  const request = (userId, rideId) =>
    call(userId, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [
      randomUUID(),
      rideId,
      'Kandivali West',
      'NMIMS',
      ...TEST_PINS,
    ]).then((r) => r.rows[0].request_id);
  const respond = (userId, requestId, accept) =>
    call(userId, 'SELECT public.respond_to_join_request($1, $2) AS s', [requestId, accept]).then(
      (r) => r.rows[0].s,
    );
  /** A ride with the given riders accepted (and their request ids). */
  const rideWithRiders = async (riders, opts) => {
    const ride = await createRide(ids.cara, opts);
    const requests = {};
    for (const rider of riders) {
      requests[rider] = await request(rider, ride);
      assert.equal(await respond(ids.cara, requests[rider], true), 'accepted');
    }
    return { ride, requests };
  };
  const start = (userId, ride) => scalar(userId, 'start_ride', ride);
  const leave = (userId, ride) => scalar(userId, 'leave_ride', ride);
  const cancel = (userId, ride) => scalar(userId, 'cancel_ride', ride);
  const remove = (userId, memberId) => scalar(userId, 'remove_ride_member', memberId);
  const lobby = (userId, ride) =>
    call(userId, 'SELECT * FROM public.list_ride_members($1)', [ride]).then((r) => r.rows);
  const membership = (userId, ride) =>
    call(userId, 'SELECT * FROM public.get_my_ride_membership($1)', [ride]).then((r) => r.rows[0]);
  const getRide = (userId, ride) =>
    call(userId, 'SELECT * FROM public.get_ride($1)', [ride]).then((r) => r.rows[0]);

  const rideRow = async (ride) =>
    (await db.query('SELECT status, started_at, completed_at FROM public.rides WHERE id = $1', [ride])).rows[0];
  const memberOf = async (ride, userId) =>
    (
      await db.query(
        `SELECT id, status, left_at FROM public.ride_members WHERE ride_id = $1 AND user_id = $2
         ORDER BY joined_at DESC LIMIT 1`,
        [ride, userId],
      )
    ).rows[0];
  const filled = async (ride) =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM public.ride_members WHERE ride_id = $1 AND status = 'active'`,
        [ride],
      )
    ).rows[0].n;
  /** Notification recipients of one type about a ride or any request on it. */
  const notified = async (type, ride) =>
    (
      await db.query(
        `SELECT user_id FROM public.notifications
         WHERE type = $1 AND (entity_id = $2 OR entity_id IN (SELECT id FROM public.ride_requests WHERE ride_id = $2))
         ORDER BY user_id`,
        [type, ride],
      )
    ).rows.map((r) => r.user_id);
  const requestStatus = async (requestId) =>
    (await db.query('SELECT status FROM public.ride_requests WHERE id = $1', [requestId])).rows[0].status;

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    // Test fixtures only, created as the database owner.
    await db.exec(`
      INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.alice}'),
        ('${ids.bob}'), ('${ids.dave}'), ('${ids.eve}');
      INSERT INTO public.profiles (id, display_name) VALUES
        ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.alice}', 'Alice Iyer'),
        ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave'), ('${ids.eve}', 'Eve');
      INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
        ('${ids.alice}', '+919888888888', 'alice@okicici');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
        ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES
        ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
        ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active');
    `);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot call any lifecycle function', async () => {
      const id = randomUUID();
      for (const name of LIFECYCLE_FUNCTIONS) {
        const sql = `SELECT * FROM public.${name}('${id}')`;
        assert.equal(await sqlStateOf(call(null, sql)), '42501', sql);
      }
    });

    it('only the creator can start, cancel, remove or read the lobby', async () => {
      const { ride } = await rideWithRiders([ids.alice]);
      const aliceSeat = await memberOf(ride, ids.alice);
      for (const userId of [ids.alice, ids.bob, ids.eve]) {
        assert.equal(await sqlStateOf(start(userId, ride)), 'VRR10');
        assert.equal(await sqlStateOf(cancel(userId, ride)), 'VRR10');
        assert.equal(await sqlStateOf(remove(userId, aliceSeat.id)), 'VRR10');
        assert.equal(await sqlStateOf(lobby(userId, ride)), 'VRR10');
      }
      assert.equal((await rideRow(ride)).status, 'open');
      assert.equal(await filled(ride), 2);
    });

    for (const [label, sql] of [
      ['start a ride directly', `UPDATE public.rides SET status = 'in_progress', started_at = now()`],
      ['leave by editing their seat', `UPDATE public.ride_members SET status = 'cancelled', left_at = now()`],
      ['delete ride history', 'DELETE FROM public.ride_members'],
    ]) {
      it(`a signed-in user cannot ${label}`, async () => {
        assert.equal(await sqlStateOf(call(ids.alice, sql)), '42501');
      });
    }
  });

  describe('timestamp constraints', () => {
    it('rejects locked with started_at, and in_progress without it', async () => {
      const ride = await createRide(ids.cara);
      assert.equal(
        await sqlStateOf(db.query(`UPDATE public.rides SET status = 'locked', started_at = now() WHERE id = $1`, [ride])),
        '23514',
      );
      assert.equal(
        await sqlStateOf(db.query(`UPDATE public.rides SET status = 'in_progress' WHERE id = $1`, [ride])),
        '23514',
      );
      assert.equal(
        await sqlStateOf(db.query(`UPDATE public.rides SET status = 'completed' WHERE id = $1`, [ride])),
        '23514',
      );
    });
  });

  describe('full ride locking', () => {
    it('the acceptance that fills the last seat locks the ride before start', async () => {
      const ride = await createRide(ids.cara, { seats: 3 });
      const aliceReq = await request(ids.alice, ride);
      const bobReq = await request(ids.bob, ride);
      const daveReq = await request(ids.dave, ride);
      assert.equal(await respond(ids.cara, aliceReq, true), 'accepted');
      assert.equal((await rideRow(ride)).status, 'open');
      assert.equal(await respond(ids.cara, bobReq, true), 'accepted');

      const row = await rideRow(ride);
      assert.equal(row.status, 'locked');
      assert.equal(row.started_at, null);
      assert.equal(await filled(ride), 3);
      // Locked means full: no more acceptances or requests, and the waiting request remains.
      assert.equal(await sqlStateOf(respond(ids.cara, daveReq, true)), 'VRQ06');
      assert.equal(await requestStatus(daveReq), 'pending');
      const view = await getRide(ids.dave, ride);
      assert.equal(view.availability, 'locked');
      assert.equal(view.joinable, false);
      // The creator can still decline it.
      assert.equal(await respond(ids.cara, daveReq, false), 'rejected');
    });

    it('a locked ride refuses new requests as full but stays in the feed as full', async () => {
      const { ride } = await rideWithRiders([ids.alice], { seats: 2 });
      assert.equal((await rideRow(ride)).status, 'locked');
      assert.equal(await sqlStateOf(request(ids.bob, ride)), 'VRQ06');
      const feed = await call(ids.bob, 'SELECT id, filled_seats, seats_limit FROM public.list_community_rides($1)', [ids.a]);
      const listed = feed.rows.find((r) => r.id === ride);
      assert.ok(listed, 'locked ride missing from the feed');
      assert.equal(Number(listed.filled_seats), listed.seats_limit);
      // Started and cancelled rides still leave the feed.
      await start(ids.cara, ride);
      const afterStart = await call(ids.bob, 'SELECT id FROM public.list_community_rides($1)', [ids.a]);
      assert.ok(!afterStart.rows.some((r) => r.id === ride));
    });
  });

  describe('leaving', () => {
    it('releases the seat, reopens a locked ride, notifies the creator once, and is safe to retry', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob], { seats: 3 });
      assert.equal((await rideRow(ride)).status, 'locked');

      assert.equal(await leave(ids.alice, ride), 'cancelled');
      const seat = await memberOf(ride, ids.alice);
      assert.equal(seat.status, 'cancelled');
      assert.ok(seat.left_at instanceof Date);
      assert.equal((await rideRow(ride)).status, 'open');
      assert.equal(await filled(ride), 2);
      assert.deepEqual(await notified('ride_member_left', ride), [ids.cara]);

      assert.equal(await leave(ids.alice, ride), 'cancelled'); // retry
      assert.deepEqual(await notified('ride_member_left', ride), [ids.cara]);
      assert.equal((await membership(ids.alice, ride)).status, 'cancelled');

      // The released seat can be taken again, and a rider who left may ask again.
      const again = await request(ids.alice, ride);
      assert.equal(await requestStatus(again), 'pending');
      const history = await db.query('SELECT count(*)::int AS n FROM public.ride_members WHERE ride_id = $1', [ride]);
      assert.equal(history.rows[0].n, 3); // nothing deleted
    });

    it('is refused for the creator, non-riders, and after start or cancellation', async () => {
      const { ride } = await rideWithRiders([ids.alice]);
      assert.equal(await sqlStateOf(leave(ids.cara, ride)), 'VRL02');
      assert.equal(await sqlStateOf(leave(ids.bob, ride)), 'VRL03');
      assert.equal(await sqlStateOf(leave(ids.alice, randomUUID())), 'VRR10');

      await start(ids.cara, ride);
      assert.equal(await sqlStateOf(leave(ids.alice, ride)), 'VRL01');
      assert.equal((await memberOf(ride, ids.alice)).status, 'active');

      const other = (await rideWithRiders([ids.bob])).ride;
      await cancel(ids.cara, other);
      assert.equal(await sqlStateOf(leave(ids.bob, other)), 'VRL01');
    });
  });

  describe('removal', () => {
    it('creator-only; releases the seat, reopens a locked ride, notifies the rider, and is safe to retry', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob], { seats: 3 });
      const aliceSeat = await memberOf(ride, ids.alice);
      // Another rider can't remove someone.
      assert.equal(await sqlStateOf(remove(ids.bob, aliceSeat.id)), 'VRR10');

      assert.equal(await remove(ids.cara, aliceSeat.id), 'removed');
      const seat = await memberOf(ride, ids.alice);
      assert.equal(seat.status, 'removed');
      assert.ok(seat.left_at instanceof Date);
      assert.equal((await rideRow(ride)).status, 'open');
      assert.equal(await filled(ride), 2);
      assert.deepEqual(await notified('ride_member_removed', ride), [ids.alice]);

      assert.equal(await remove(ids.cara, aliceSeat.id), 'removed'); // retry
      assert.deepEqual(await notified('ride_member_removed', ride), [ids.alice]);

      // The removed rider sees what happened and can't ask to join again.
      const mine = await membership(ids.alice, ride);
      assert.equal(mine.status, 'removed');
      assert.equal(mine.ride_destination, 'NMIMS');
      assert.equal(mine.creator_name, 'Cara Shah');
      assert.equal(await sqlStateOf(request(ids.alice, ride)), 'VRQ11');
      assert.equal(await leave(ids.alice, ride), 'removed');
      assert.deepEqual(
        (await lobby(ids.cara, ride)).map((m) => m.display_name),
        ['Cara Shah', 'Bob Mehta'],
      );
    });

    it('refuses the creator’s own seat, riders who left, and after start', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob]);
      const creatorSeat = await memberOf(ride, ids.cara);
      assert.equal(await sqlStateOf(remove(ids.cara, creatorSeat.id)), 'VRL02');
      assert.equal(await sqlStateOf(remove(ids.cara, randomUUID())), 'VRR10');

      await leave(ids.alice, ride);
      const aliceSeat = await memberOf(ride, ids.alice);
      assert.equal(await sqlStateOf(remove(ids.cara, aliceSeat.id)), 'VRL04');
      assert.equal((await memberOf(ride, ids.alice)).status, 'cancelled');

      await start(ids.cara, ride);
      const bobSeat = await memberOf(ride, ids.bob);
      assert.equal(await sqlStateOf(remove(ids.cara, bobSeat.id)), 'VRL01');
      assert.equal((await memberOf(ride, ids.bob)).status, 'active');
    });
  });

  describe('early start', () => {
    it('moves open to in_progress with started_at, closes waiting requests and notifies everyone once', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob]);
      const daveReq = await request(ids.dave, ride);

      assert.equal(await start(ids.cara, ride), 'in_progress');
      const row = await rideRow(ride);
      assert.equal(row.status, 'in_progress');
      assert.ok(row.started_at instanceof Date);
      assert.equal(row.completed_at, null);
      assert.equal(await requestStatus(daveReq), 'cancelled');
      assert.deepEqual(await notified('ride_started', ride), [ids.alice, ids.bob].sort());
      assert.deepEqual(await notified('join_request_closed', ride), [ids.dave]);

      assert.equal(await start(ids.cara, ride), 'in_progress'); // retry
      assert.equal((await rideRow(ride)).started_at.getTime(), row.started_at.getTime());
      assert.deepEqual(await notified('ride_started', ride), [ids.alice, ids.bob].sort());

      // Remaining seats are closed: no requests or acceptances after start.
      assert.equal(await sqlStateOf(request(ids.dave, ride)), 'VRQ03');
      assert.equal(await sqlStateOf(respond(ids.cara, daveReq, true)), 'VRQ03');
      assert.equal(await filled(ride), 3);
      const view = await getRide(ids.alice, ride);
      assert.equal(view.availability, 'in_progress');
      // Nothing is cancelled or due once the ride has started.
      assert.equal(await sqlStateOf(cancel(ids.cara, ride)), 'VRL01');
      const money = await db.query(
        'SELECT (SELECT count(*) FROM public.ride_fares)::int AS fares, (SELECT count(*) FROM public.payments)::int AS payments',
      );
      assert.deepEqual(money.rows[0], { fares: 0, payments: 0 });
    });

    it('moves a locked ride straight to in_progress, and a new request after start is refused', async () => {
      const { ride } = await rideWithRiders([ids.alice], { seats: 2 });
      assert.equal((await rideRow(ride)).status, 'locked');
      assert.equal(await start(ids.cara, ride), 'in_progress');
      const row = await rideRow(ride);
      assert.equal(row.status, 'in_progress');
      assert.ok(row.started_at instanceof Date);

      const open = await createRide(ids.cara);
      await start(ids.cara, open);
      assert.equal(await sqlStateOf(request(ids.bob, open)), 'VRQ03');
    });

    it('refuses cancelled, settled and completed rides', async () => {
      const ride = await createRide(ids.cara);
      await cancel(ids.cara, ride);
      assert.equal(await sqlStateOf(start(ids.cara, ride)), 'VRL01');
      for (const [status, completed] of [
        ['awaiting_settlement', 'NULL'],
        ['completed', 'now()'],
      ]) {
        const done = await createRide(ids.cara);
        await db.query(
          `UPDATE public.rides SET status = $2, started_at = now(), completed_at = ${completed} WHERE id = $1`,
          [done, status],
        );
        assert.equal(await sqlStateOf(start(ids.cara, done)), 'VRL01');
        assert.equal(await sqlStateOf(cancel(ids.cara, done)), 'VRL01');
        assert.equal((await rideRow(done)).status, status);
      }
    });
  });

  describe('cancellation', () => {
    it('cancels before start, closes waiting requests, and notifies riders and requesters once', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob]);
      const daveReq = await request(ids.dave, ride);

      assert.equal(await cancel(ids.cara, ride), 'cancelled');
      const row = await rideRow(ride);
      assert.equal(row.status, 'cancelled');
      assert.equal(row.started_at, null);
      assert.equal(await requestStatus(daveReq), 'cancelled');
      // Accepted riders and the pending requester; the creator isn't notified of their own action.
      assert.deepEqual(await notified('ride_cancelled', ride), [ids.alice, ids.bob, ids.dave].sort());

      assert.equal(await cancel(ids.cara, ride), 'cancelled'); // retry
      assert.equal((await notified('ride_cancelled', ride)).length, 3);

      // History is kept and nothing is due.
      assert.equal(await filled(ride), 3);
      const money = await db.query(
        'SELECT (SELECT count(*) FROM public.ride_fares)::int AS fares, (SELECT count(*) FROM public.payments)::int AS payments',
      );
      assert.deepEqual(money.rows[0], { fares: 0, payments: 0 });
      const view = await getRide(ids.alice, ride);
      assert.equal(view.availability, 'cancelled');
      assert.equal(view.viewer_role, 'rider');
      assert.equal((await membership(ids.alice, ride)).ride_status, 'cancelled');

      // Nothing else can happen to a cancelled ride.
      assert.equal(await sqlStateOf(request(ids.dave, ride)), 'VRQ03');
      assert.equal(await sqlStateOf(respond(ids.cara, daveReq, true)), 'VRQ03');
      assert.equal(await sqlStateOf(leave(ids.alice, ride)), 'VRL01');
      const aliceSeat = await memberOf(ride, ids.alice);
      assert.equal(await sqlStateOf(remove(ids.cara, aliceSeat.id)), 'VRL01');
    });

    it('cancels a locked ride', async () => {
      const { ride } = await rideWithRiders([ids.alice], { seats: 2 });
      assert.equal(await cancel(ids.cara, ride), 'cancelled');
      assert.equal((await rideRow(ride)).status, 'cancelled');
      assert.deepEqual(await notified('ride_cancelled', ride), [ids.alice]);
    });
  });

  describe('lobby', () => {
    it('lists active members, creator first, with public fields only', async () => {
      const { ride } = await rideWithRiders([ids.alice, ids.bob]);
      const rows = await lobby(ids.cara, ride);
      assert.deepEqual(
        rows.map((m) => [m.display_name, m.is_creator, m.origin]),
        [
          ['Cara Shah', true, 'Borivali West'],
          ['Alice Iyer', false, 'Kandivali West'],
          ['Bob Mehta', false, 'Kandivali West'],
        ],
      );
      assert.deepEqual(Object.keys(rows[0]).sort(), [
        'destination',
        'display_name',
        'id',
        'is_creator',
        'joined_at',
        'origin',
        'photo_url',
      ]);
      assert.doesNotMatch(JSON.stringify(rows), /9888888888|okicici/);
    });

    it('get_my_ride_membership returns only the caller’s own membership', async () => {
      const { ride } = await rideWithRiders([ids.alice]);
      assert.equal((await membership(ids.alice, ride)).status, 'active');
      assert.equal(await membership(ids.bob, ride), undefined);
      assert.equal(await membership(ids.eve, ride), undefined);
    });
  });
});
