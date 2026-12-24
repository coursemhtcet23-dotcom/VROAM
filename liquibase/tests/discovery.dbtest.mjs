// Changelog 006 (Task 04): community-scoped ride discovery, visibility, capacity, pagination.
// Run with `npm run test:db` (no Docker; see harness.mjs).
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
  TEST_PIN_COLUMNS,
  TEST_PIN_VALUES,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const task04 = changesets.filter((cs) => cs.file.endsWith('006-ride-discovery.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  carol: '00000000-0000-4000-8000-00000000000c',
  dave: '00000000-0000-4000-8000-00000000000d',
  eve: '00000000-0000-4000-8000-00000000000e',
  a: '30000000-0000-4000-8000-00000000000a',
  b: '30000000-0000-4000-8000-00000000000b',
  restricted: '30000000-0000-4000-8000-00000000000c',
  archived: '30000000-0000-4000-8000-00000000000d',
  paging: '30000000-0000-4000-8000-00000000000e',
  missing: '30000000-0000-4000-8000-0000000000ff',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

const FEED_COLUMNS = [
  'audience_names',
  'creator_name',
  'creator_photo_url',
  'departure_time',
  'destination',
  'filled_seats',
  'id',
  'is_creator',
  'origin',
  'ride_type',
  'seats_limit',
  'split_method',
];

describe('changelog 006 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  it('applies, rolls back 006, and re-applies', async () => {
    assert.deepEqual(
      task04.map((cs) => cs.id),
      ['vroam:021-rides-open-departure-index', 'vroam:022-ride-discovery-functions'],
    );
    await applyChangesets(db, changesets);
    await rollbackChangesets(db, task04);
    const fns = await db.query(
      `SELECT proname FROM pg_proc WHERE proname IN ('list_community_rides', 'get_ride')`,
    );
    assert.equal(fns.rows.length, 0);
    const index = await db.query(`SELECT 1 FROM pg_class WHERE relname = 'rides_open_departure_idx'`);
    assert.equal(index.rows.length, 0);
    await applyChangesets(db, task04);
  });
});

describe('ride discovery (changelog 006)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const createRide = (userId, overrides = {}) => {
    const a = {
      origin: 'Borivali West',
      destination: 'NMIMS',
      departure: hoursFromNow(2),
      seats: 4,
      rideType: 'cab',
      meetingPoint: 'Outside Gate 1',
      notes: 'Two bags',
      communities: [ids.a],
      ...overrides,
    };
    return as(userId, (tx) =>
      tx.query('SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
        randomUUID(),
        a.origin,
        a.destination,
        a.departure,
        a.seats,
        a.rideType,
        'equal',
        a.meetingPoint,
        a.notes,
        a.communities,
        ...TEST_PINS,
      ]),
    ).then((r) => r.rows[0].id);
  };
  const feed = (userId, communityId, f = {}) =>
    as(userId, (tx) =>
      tx.query('SELECT * FROM public.list_community_rides($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
        communityId,
        f.search ?? null,
        f.from ?? null,
        f.before ?? null,
        f.rideType ?? null,
        f.minSeats ?? null,
        f.afterDeparture ?? null,
        f.afterId ?? null,
        f.limit ?? null,
      ]),
    ).then((r) => r.rows);
  const feedIds = async (userId, communityId, f) =>
    (await feed(userId, communityId, f)).map((r) => r.id);
  const getRide = (userId, rideId) =>
    as(userId, (tx) => tx.query('SELECT * FROM public.get_ride($1)', [rideId])).then(
      (r) => r.rows[0],
    );
  const addRider = (rideId, userId) =>
    db.query(
      `INSERT INTO public.ride_members (ride_id, user_id, origin, destination) VALUES ($1, $2, 'A', 'B')`,
      [rideId, userId],
    );

  // rideA: Bob → Alpha. rideB: Carol → Beta. rideAB: Alice → Alpha + Beta.
  let rideA;
  let rideB;
  let rideAB;

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    // Test fixtures only, created as the database owner.
    await db.exec(`
      INSERT INTO auth.users (id) VALUES
        ('${ids.admin}'), ('${ids.alice}'), ('${ids.bob}'), ('${ids.carol}'), ('${ids.dave}'), ('${ids.eve}');
      INSERT INTO public.profiles (id, display_name, profile_photo_url) VALUES
        ('${ids.admin}', 'Admin', NULL), ('${ids.alice}', 'Alice Rao', 'https://example.test/a.png'),
        ('${ids.bob}', 'Bob Shah', NULL), ('${ids.carol}', 'Carol Iyer', NULL),
        ('${ids.dave}', 'Dave', NULL), ('${ids.eve}', 'Eve', NULL);
      INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
        ('${ids.bob}', '+919999999999', 'bob@okaxis');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
        ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
        ('${ids.b}', 'Beta', 'transit', 'open', 'active', '${ids.admin}'),
        ('${ids.restricted}', 'Gamma', 'college', 'restricted', 'active', '${ids.admin}'),
        ('${ids.archived}', 'Delta', 'other', 'open', 'active', '${ids.admin}'),
        ('${ids.paging}', 'Paging', 'other', 'open', 'active', '${ids.admin}');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES
        ('${ids.a}', '${ids.alice}', 'active'),
        ('${ids.b}', '${ids.alice}', 'active'),
        ('${ids.a}', '${ids.bob}', 'active'),
        ('${ids.archived}', '${ids.bob}', 'active'),
        ('${ids.b}', '${ids.carol}', 'active'),
        ('${ids.paging}', '${ids.carol}', 'active'),
        ('${ids.restricted}', '${ids.dave}', 'pending'),
        ('${ids.a}', '${ids.eve}', 'active');
    `);
    rideA = await createRide(ids.bob, { departure: hoursFromNow(3), communities: [ids.a] });
    rideB = await createRide(ids.carol, {
      origin: 'Andheri East',
      departure: hoursFromNow(4),
      communities: [ids.b],
    });
    rideAB = await createRide(ids.alice, {
      origin: 'Kandivali West',
      departure: hoursFromNow(5),
      rideType: 'auto',
      communities: [ids.a, ids.b],
    });
    await db.exec(`UPDATE public.communities SET status = 'archived' WHERE id = '${ids.archived}'`);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot call the discovery functions', async () => {
      assert.equal(await sqlStateOf(feed(null, ids.a)), '42501');
      assert.equal(await sqlStateOf(getRide(null, rideA)), '42501');
    });

    it('direct table reads still return only rides the caller created', async () => {
      const rows = await as(ids.bob, (tx) =>
        tx.query('SELECT id FROM public.rides WHERE id = ANY ($1)', [[rideA, rideB, rideAB]]),
      );
      assert.deepEqual(
        rows.rows.map((r) => r.id),
        [rideA],
      );
      const members = await as(ids.bob, (tx) =>
        tx.query('SELECT ride_id FROM public.ride_members WHERE ride_id = $1', [rideAB]),
      );
      assert.equal(members.rows.length, 0);
    });
  });

  describe('community scoping', () => {
    it('lists rides shared with the community, in departure order', async () => {
      assert.deepEqual(await feedIds(ids.bob, ids.a), [rideA, rideAB]);
      assert.deepEqual(await feedIds(ids.carol, ids.b), [rideB, rideAB]);
    });

    it('a user with overlapping memberships sees each community’s rides', async () => {
      assert.deepEqual(await feedIds(ids.alice, ids.a), [rideA, rideAB]);
      assert.deepEqual(await feedIds(ids.alice, ids.b), [rideB, rideAB]);
    });

    it('refuses a community the caller is not an active member of', async () => {
      assert.equal(await sqlStateOf(feed(ids.bob, ids.b)), 'VRR11'); // never joined
      assert.equal(await sqlStateOf(feed(ids.dave, ids.restricted)), 'VRR11'); // pending
      assert.equal(await sqlStateOf(feed(ids.bob, ids.archived)), 'VRR11'); // archived community
      assert.equal(await sqlStateOf(feed(ids.bob, ids.missing)), 'VRR11');
      assert.equal(await sqlStateOf(feed(ids.bob, null)), 'VRR11');
    });

    it('get_ride hides rides outside the caller’s communities like missing rides', async () => {
      assert.equal(await sqlStateOf(getRide(ids.bob, rideB)), 'VRR10');
      assert.equal(await sqlStateOf(getRide(ids.dave, rideA)), 'VRR10');
      assert.equal(await sqlStateOf(getRide(ids.bob, randomUUID())), 'VRR10');
      assert.equal((await getRide(ids.bob, rideAB)).viewer_role, 'community');
    });

    it('shows only audience communities the viewer belongs to (all for the creator)', async () => {
      const bobView = (await feed(ids.bob, ids.a)).find((r) => r.id === rideAB);
      assert.deepEqual(bobView.audience_names, ['Alpha']);
      const carolView = (await feed(ids.carol, ids.b)).find((r) => r.id === rideAB);
      assert.deepEqual(carolView.audience_names, ['Beta']);
      const aliceView = await getRide(ids.alice, rideAB);
      assert.deepEqual(aliceView.audience_names, ['Alpha', 'Beta']);
    });

    it('leaving a community removes its rides; the creator keeps access to their own ride', async () => {
      const ride = await createRide(ids.eve, { communities: [ids.a] });
      assert.ok((await feedIds(ids.bob, ids.a)).includes(ride));
      await as(ids.eve, (tx) => tx.query('SELECT public.leave_community($1)', [ids.a]));
      assert.equal(await sqlStateOf(feed(ids.eve, ids.a)), 'VRR11');
      assert.equal(await sqlStateOf(getRide(ids.eve, rideA)), 'VRR10');
      const own = await getRide(ids.eve, ride);
      assert.equal(own.viewer_role, 'creator');
      assert.deepEqual(own.audience_names, ['Alpha']);
      await db.query(`UPDATE public.rides SET status = 'cancelled' WHERE id = $1`, [ride]);
    });
  });

  describe('public fields only', () => {
    it('feed rows contain only public ride and creator fields', async () => {
      const rows = await feed(ids.bob, ids.a);
      for (const row of rows) assert.deepEqual(Object.keys(row).sort(), FEED_COLUMNS);
      const own = rows.find((r) => r.id === rideA);
      assert.equal(own.creator_name, 'Bob Shah');
      assert.equal(own.is_creator, true);
      const other = rows.find((r) => r.id === rideAB);
      assert.equal(other.creator_name, 'Alice Rao');
      assert.equal(other.creator_photo_url, 'https://example.test/a.png');
      assert.equal(other.is_creator, false);
      const text = JSON.stringify(rows);
      for (const secret of ['+919999999999', 'bob@okaxis', 'Outside Gate 1', 'Two bags']) {
        assert.ok(!text.includes(secret), `feed leaked ${secret}`);
      }
    });

    it('get_ride returns the meeting point only to the creator and accepted riders', async () => {
      assert.equal((await getRide(ids.alice, rideA)).meeting_point, null);
      assert.equal((await getRide(ids.bob, rideA)).meeting_point, 'Outside Gate 1');
      const ride = await createRide(ids.bob, { communities: [ids.a] });
      await addRider(ride, ids.dave); // accepted rider outside the audience
      const asRider = await getRide(ids.dave, ride);
      assert.equal(asRider.viewer_role, 'rider');
      assert.equal(asRider.meeting_point, 'Outside Gate 1');
      assert.deepEqual(asRider.audience_names, []);
      assert.equal(asRider.joinable, false);
    });
  });

  describe('capacity', () => {
    it('counts the creator and accepted riders, never pending requests', async () => {
      const ride = await createRide(ids.bob, { seats: 3, communities: [ids.a] });
      const row = async () => (await feed(ids.alice, ids.a)).find((r) => r.id === ride);
      assert.equal(Number((await row()).filled_seats), 1);
      assert.equal((await row()).seats_limit, 3);
      await db.query(
        `INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, ${TEST_PIN_COLUMNS}) VALUES ($1, $2, 'A', 'B', ${TEST_PIN_VALUES})`,
        [ride, ids.eve],
      );
      assert.equal(Number((await row()).filled_seats), 1);
      await addRider(ride, ids.alice);
      assert.equal(Number((await row()).filled_seats), 2);
      // A rider who left or was removed frees their seat.
      await db.query(
        `INSERT INTO public.ride_members (ride_id, user_id, origin, destination, status, left_at)
         VALUES ($1, $2, 'A', 'B', 'removed', now())`,
        [ride, ids.carol],
      );
      assert.equal(Number((await row()).filled_seats), 2);
    });

    it('an open future ride with seats left is joinable for a community viewer', async () => {
      const view = await getRide(ids.carol, rideAB);
      assert.equal(view.availability, 'open');
      assert.equal(view.joinable, true);
      assert.equal((await getRide(ids.alice, rideAB)).joinable, false); // own ride
    });

    it('a full open ride stays listed but is not joinable', async () => {
      const ride = await createRide(ids.bob, { seats: 2, communities: [ids.a] });
      await addRider(ride, ids.alice);
      const listed = (await feed(ids.alice, ids.a)).find((r) => r.id === ride);
      assert.equal(Number(listed.filled_seats), 2);
      assert.ok(!(await feedIds(ids.alice, ids.a, { minSeats: 1 })).includes(ride));
      const view = await getRide(ids.alice, ride);
      assert.equal(view.viewer_role, 'rider');
      assert.equal(view.availability, 'full');
      assert.equal(view.joinable, false);
    });
  });

  describe('non-joinable rides', () => {
    for (const [label, update, availability] of [
      // A locked (full, not started) ride stays listed since changelog 008; see lifecycle tests.
      ['started', `status = 'in_progress', started_at = now()`, 'in_progress'],
      ['cancelled', `status = 'cancelled'`, 'cancelled'],
      ['departed', `departure_time = now() - interval '1 minute'`, 'departed'],
    ]) {
      it(`a ${label} ride leaves the feed and shows as ${availability} by link`, async () => {
        const ride = await createRide(ids.bob, { communities: [ids.a] });
        assert.ok((await feedIds(ids.alice, ids.a)).includes(ride));
        await db.query(`UPDATE public.rides SET ${update} WHERE id = $1`, [ride]);
        assert.ok(!(await feedIds(ids.alice, ids.a)).includes(ride));
        const view = await getRide(ids.alice, ride);
        assert.equal(view.availability, availability);
        assert.equal(view.joinable, false);
      });
    }

    it('Women Only rides are not shown through community membership', async () => {
      const ride = await createRide(ids.bob, { communities: [ids.a] });
      await db.query(`UPDATE public.rides SET gender_preference = 'women_only' WHERE id = $1`, [ride]);
      assert.ok(!(await feedIds(ids.alice, ids.a)).includes(ride));
      assert.equal(await sqlStateOf(getRide(ids.alice, ride)), 'VRR10');
      assert.equal((await getRide(ids.bob, ride)).viewer_role, 'creator');
    });
  });

  describe('filters', () => {
    it('searches origin and destination labels case-insensitively', async () => {
      assert.deepEqual(await feedIds(ids.alice, ids.b, { search: '  andheri ' }), [rideB]);
      assert.deepEqual(await feedIds(ids.alice, ids.b, { search: 'nmims' }), [rideB, rideAB]);
      assert.deepEqual(await feedIds(ids.alice, ids.b, { search: 'Powai' }), []);
    });

    it('matches LIKE wildcards literally', async () => {
      assert.deepEqual(await feedIds(ids.alice, ids.b, { search: '%' }), []);
      assert.deepEqual(await feedIds(ids.alice, ids.b, { search: '_' }), []);
    });

    it('filters by departure window, ride type and seats', async () => {
      assert.deepEqual(
        await feedIds(ids.alice, ids.b, { from: hoursFromNow(4.5), before: hoursFromNow(6) }),
        [rideAB],
      );
      assert.deepEqual(await feedIds(ids.alice, ids.b, { rideType: 'auto' }), [rideAB]);
      assert.deepEqual(await feedIds(ids.alice, ids.b, { minSeats: 3 }), [rideB, rideAB]);
    });

    it('filters never widen visibility', async () => {
      assert.equal(await sqlStateOf(feed(ids.bob, ids.b, { search: 'Andheri' })), 'VRR11');
      assert.ok(!(await feedIds(ids.bob, ids.a, { search: 'Andheri' })).includes(rideB));
    });

    it('rejects invalid filters and half cursors', async () => {
      assert.equal(await sqlStateOf(feed(ids.alice, ids.a, { rideType: 'jet' })), 'VRR12');
      assert.equal(await sqlStateOf(feed(ids.alice, ids.a, { minSeats: 4 })), 'VRR12');
      assert.equal(await sqlStateOf(feed(ids.alice, ids.a, { minSeats: 0 })), 'VRR12');
      assert.equal(await sqlStateOf(feed(ids.alice, ids.a, { afterId: rideA })), 'VRR12');
    });
  });

  describe('pagination', () => {
    let all;

    before(async () => {
      // Seven rides, three sharing one departure time, to exercise the id tie-break.
      const tie = hoursFromNow(10);
      const departures = [hoursFromNow(8), tie, tie, tie, hoursFromNow(9), hoursFromNow(12), hoursFromNow(11)];
      for (const departure of departures) {
        await createRide(ids.carol, { departure, communities: [ids.paging] });
      }
      all = await feed(ids.carol, ids.paging, { limit: 50 });
    });

    it('orders by departure time, then id', () => {
      assert.equal(all.length, 7);
      const keys = all.map((r) => [new Date(r.departure_time).getTime(), r.id]);
      const sorted = [...keys].sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : 1));
      assert.deepEqual(keys, sorted);
    });

    it('pages through every ride exactly once with a keyset cursor', async () => {
      const seen = [];
      let cursor = {};
      for (let page = 0; page < 10; page += 1) {
        const rows = await feed(ids.carol, ids.paging, { limit: 2, ...cursor });
        if (rows.length === 0) break;
        assert.ok(rows.length <= 2);
        seen.push(...rows.map((r) => r.id));
        const last = rows[rows.length - 1];
        cursor = { afterDeparture: last.departure_time, afterId: last.id };
      }
      assert.deepEqual(
        seen,
        all.map((r) => r.id),
      );
    });

    it('clamps the page size', async () => {
      assert.equal((await feed(ids.carol, ids.paging, { limit: 0 })).length, 1);
      assert.equal((await feed(ids.carol, ids.paging, { limit: 1000 })).length, 7);
    });
  });
});
