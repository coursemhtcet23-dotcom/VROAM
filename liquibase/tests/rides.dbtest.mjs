// Changelog 005 (Task 05): ride creation round trip, RLS, atomicity, idempotency, validation.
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
const task05 = changesets.filter((cs) => cs.file.endsWith('005-ride-creation.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  carol: '00000000-0000-4000-8000-00000000000c',
  noProfile: '00000000-0000-4000-8000-00000000000d',
  a: '20000000-0000-4000-8000-00000000000a',
  b: '20000000-0000-4000-8000-00000000000b',
  restricted: '20000000-0000-4000-8000-00000000000c',
  archived: '20000000-0000-4000-8000-00000000000d',
  missing: '20000000-0000-4000-8000-0000000000ff',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

const createArgs = (overrides = {}) => ({
  key: randomUUID(),
  origin: 'Borivali West',
  destination: 'NMIMS (Via Park)',
  departure: hoursFromNow(2),
  seats: 4,
  rideType: 'cab',
  split: 'equal',
  meetingPoint: 'Outside Gate 1',
  notes: null,
  communities: [ids.a],
  ...overrides,
});

describe('changelog 005 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  it('applies, rolls back 005, and re-applies', async () => {
    assert.deepEqual(
      task05.map((cs) => cs.id),
      [
        'vroam:016-ride-meeting-point-and-request-key',
        'vroam:017-rides-require-audience-function',
        'vroam:018-rides-require-audience-trigger',
        'vroam:019-ride-privileges-and-rls-policies',
        'vroam:020-ride-creation-functions',
      ],
    );
    await applyChangesets(db, changesets);
    await rollbackChangesets(db, task05);
    const column = await db.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'rides' AND column_name = 'meeting_point'`,
    );
    assert.equal(column.rows.length, 0);
    const fn = await db.query(`SELECT 1 FROM pg_proc WHERE proname = 'create_ride'`);
    assert.equal(fn.rows.length, 0);
    const trigger = await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'rides_require_audience'`);
    assert.equal(trigger.rows.length, 0);
    await applyChangesets(db, task05);
  });
});

describe('ride creation (changelog 005)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const createRide = (userId, args = createArgs()) =>
    as(userId, (tx) =>
      tx.query('SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
        args.key,
        args.origin,
        args.destination,
        args.departure,
        args.seats,
        args.rideType,
        args.split,
        args.meetingPoint,
        args.notes,
        args.communities,
        ...TEST_PINS,
      ]),
    ).then((r) => r.rows[0].id);
  const getMyRide = (userId, rideId) =>
    as(userId, (tx) => tx.query('SELECT * FROM public.get_my_ride($1)', [rideId])).then(
      (r) => r.rows[0],
    );
  const counts = async () =>
    (
      await db.query(`SELECT
        (SELECT count(*) FROM public.rides)::int AS rides,
        (SELECT count(*) FROM public.ride_communities)::int AS audience,
        (SELECT count(*) FROM public.ride_members)::int AS members`)
    ).rows[0];

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    // Test fixtures only, created as the database owner.
    await db.exec(`
      INSERT INTO auth.users (id) VALUES
        ('${ids.admin}'), ('${ids.alice}'), ('${ids.bob}'), ('${ids.carol}'), ('${ids.noProfile}');
      INSERT INTO public.profiles (id, display_name) VALUES
        ('${ids.admin}', 'Admin'), ('${ids.alice}', 'Alice'), ('${ids.bob}', 'Bob'), ('${ids.carol}', 'Carol');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
        ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
        ('${ids.b}', 'Beta', 'transit', 'open', 'active', '${ids.admin}'),
        ('${ids.restricted}', 'Gamma', 'college', 'restricted', 'active', '${ids.admin}'),
        ('${ids.archived}', 'Delta', 'other', 'open', 'active', '${ids.admin}');
      INSERT INTO public.community_members (community_id, user_id, status) VALUES
        ('${ids.a}', '${ids.alice}', 'active'),
        ('${ids.b}', '${ids.alice}', 'active'),
        ('${ids.restricted}', '${ids.alice}', 'pending'),
        ('${ids.archived}', '${ids.alice}', 'active'),
        ('${ids.a}', '${ids.bob}', 'active');
      UPDATE public.communities SET status = 'archived' WHERE id = '${ids.archived}';
    `);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot create or read rides', async () => {
      assert.equal(
        await sqlStateOf(as(null, (tx) => tx.query('SELECT id FROM public.rides'))),
        '42501',
      );
      assert.equal(await sqlStateOf(createRide(null)), '42501');
      assert.equal(
        await sqlStateOf(as(null, (tx) => tx.query('SELECT * FROM public.get_my_ride($1)', [ids.a]))),
        '42501',
      );
    });

    it('requires a signed-in user with a profile', async () => {
      const state = await sqlStateOf(
        db.transaction(async (tx) => {
          await tx.exec('SET LOCAL ROLE authenticated');
          return tx.query(
            'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
            [...Object.values(createArgs()), ...TEST_PINS],
          );
        }),
      );
      assert.equal(state, '28000');
      assert.equal(await sqlStateOf(createRide(ids.noProfile)), 'P0002');
    });

    for (const [label, sql, params] of [
      [
        'insert a ride directly (any creator)',
        `INSERT INTO public.rides (creator_id, origin, destination, departure_time, ride_type, split_method, ${TEST_PIN_COLUMNS})
         VALUES ($1, 'A', 'B', now() + interval '1 hour', 'cab', 'equal', ${TEST_PIN_VALUES})`,
        [ids.bob],
      ],
      [
        'insert an audience link',
        `INSERT INTO public.ride_communities (ride_id, community_id) VALUES (gen_random_uuid(), $1)`,
        [ids.a],
      ],
      [
        'insert a ride member',
        `INSERT INTO public.ride_members (ride_id, user_id, origin, destination) VALUES (gen_random_uuid(), $1, 'A', 'B')`,
        [ids.alice],
      ],
      ['update rides', `UPDATE public.rides SET seats_limit = 4`, []],
      ['delete audience links', 'DELETE FROM public.ride_communities', []],
    ]) {
      it(`a signed-in user cannot ${label}`, async () => {
        assert.equal(await sqlStateOf(as(ids.alice, (tx) => tx.query(sql, params))), '42501');
      });
    }
  });

  describe('posting', () => {
    let rideId;

    it('creates the ride, its audience, and the creator member together', async () => {
      const args = createArgs({
        origin: '  Borivali West ',
        meetingPoint: ' Outside Gate 1 ',
        notes: '  Two bags ',
        communities: [ids.a, ids.b, ids.a],
      });
      rideId = await createRide(ids.alice, args);

      const ride = (await db.query('SELECT * FROM public.rides WHERE id = $1', [rideId])).rows[0];
      assert.equal(ride.creator_id, ids.alice);
      assert.equal(ride.origin, 'Borivali West');
      assert.equal(ride.meeting_point, 'Outside Gate 1');
      assert.equal(ride.notes, 'Two bags');
      assert.equal(ride.gender_preference, 'everyone');
      assert.equal(ride.status, 'open');

      const audience = await db.query(
        'SELECT community_id FROM public.ride_communities WHERE ride_id = $1 ORDER BY community_id',
        [rideId],
      );
      assert.deepEqual(
        audience.rows.map((r) => r.community_id),
        [ids.a, ids.b],
      );

      const members = await db.query(
        'SELECT user_id, status, origin, destination FROM public.ride_members WHERE ride_id = $1',
        [rideId],
      );
      assert.deepEqual(members.rows, [
        { user_id: ids.alice, status: 'active', origin: 'Borivali West', destination: 'NMIMS (Via Park)' },
      ]);
    });

    it('always uses the caller as creator', async () => {
      const bobRide = await createRide(ids.bob);
      const ride = (await db.query('SELECT creator_id FROM public.rides WHERE id = $1', [bobRide]))
        .rows[0];
      assert.equal(ride.creator_id, ids.bob);
    });

    it('returns a persisted summary to the creator only', async () => {
      const summary = await getMyRide(ids.alice, rideId);
      assert.equal(summary.meeting_point, 'Outside Gate 1');
      assert.equal(Number(summary.filled_seats), 1);
      assert.deepEqual(summary.audience_names, ['Alpha', 'Beta']);
      assert.equal(await sqlStateOf(getMyRide(ids.bob, rideId)), 'VRR10');
    });

    it('converts a timezone-qualified departure to the same instant', async () => {
      const departure = new Date(Date.now() + 5 * 3_600_000);
      departure.setUTCSeconds(0, 0);
      // The same instant written in India Standard Time (+05:30).
      const ist = new Date(departure.getTime() + 330 * 60_000);
      const istText = `${ist.toISOString().slice(0, 19)}+05:30`;
      const id = await createRide(ids.alice, createArgs({ departure: istText }));
      const stored = (
        await db.query('SELECT departure_time FROM public.rides WHERE id = $1', [id])
      ).rows[0].departure_time;
      assert.equal(new Date(stored).getTime(), departure.getTime());
    });
  });

  describe('retries', () => {
    it('returns the same ride for a repeated request key without duplicating anything', async () => {
      const args = createArgs();
      const first = await createRide(ids.alice, args);
      const before = await counts();
      const second = await createRide(ids.alice, args);
      assert.equal(second, first);
      assert.deepEqual(await counts(), before);
    });

    it('resolves a retry even after the departure time has passed', async () => {
      const args = createArgs();
      const first = await createRide(ids.alice, args);
      // The client resends the identical payload, whose departure is now in the past.
      assert.equal(await createRide(ids.alice, { ...args, departure: hoursFromNow(-1) }), first);
    });

    it('scopes request keys to the creator', async () => {
      const args = createArgs();
      const aliceRide = await createRide(ids.alice, args);
      const bobRide = await createRide(ids.bob, args);
      assert.notEqual(aliceRide, bobRide);
    });
  });

  describe('audience validation and rollback', () => {
    for (const [label, communities] of [
      ['an empty audience', []],
      ['a community with only a pending request', [ids.restricted]],
      ['an archived community', [ids.archived]],
      ['an unknown community', [ids.missing]],
      ['a mix of allowed and disallowed communities', [ids.a, ids.restricted]],
      ['more than 20 communities', Array.from({ length: 21 }, () => randomUUID())],
    ]) {
      it(`rejects ${label} and writes nothing`, async () => {
        const before = await counts();
        assert.equal(await sqlStateOf(createRide(ids.alice, createArgs({ communities }))), 'VRR04');
        assert.deepEqual(await counts(), before);
      });
    }

    it('rejects a community the creator is not a member of', async () => {
      assert.equal(await sqlStateOf(createRide(ids.carol)), 'VRR04');
      assert.equal(await sqlStateOf(createRide(ids.bob, createArgs({ communities: [ids.b] }))), 'VRR04');
    });

    it('cannot commit a ride without an audience, even as the owner, and rolls back its member', async () => {
      const before = await counts();
      const state = await sqlStateOf(
        db.transaction((tx) =>
          tx.query(
            `INSERT INTO public.rides (creator_id, origin, destination, departure_time, ride_type, split_method, ${TEST_PIN_COLUMNS})
             VALUES ($1, 'A', 'B', now() + interval '1 hour', 'cab', 'equal', ${TEST_PIN_VALUES})`,
            [ids.alice],
          ),
        ),
      );
      assert.equal(state, 'VRR04');
      assert.deepEqual(await counts(), before);
    });
  });

  describe('field validation', () => {
    for (const [label, overrides, code] of [
      ['a blank origin', { origin: '   ' }, 'VRR01'],
      ['the same origin and destination', { destination: 'borivali west' }, 'VRR01'],
      ['a 121-character origin', { origin: 'x'.repeat(121) }, 'VRR01'],
      ['a past departure', { departure: hoursFromNow(-1) }, 'VRR02'],
      ['a departure beyond 30 days', { departure: hoursFromNow(24 * 31) }, 'VRR02'],
      ['zero seats', { seats: 0 }, 'VRR03'],
      ['five seats', { seats: 5 }, 'VRR03'],
      ['an unsupported ride type', { rideType: 'other' }, 'VRR06'],
      ['distance split (not approved)', { split: 'distance' }, 'VRR05'],
      ['a 121-character meeting point', { meetingPoint: 'm'.repeat(121) }, 'VRR07'],
      ['a 501-character note', { notes: 'n'.repeat(501) }, 'VRR07'],
    ]) {
      it(`rejects ${label}`, async () => {
        const before = await counts();
        assert.equal(await sqlStateOf(createRide(ids.alice, createArgs(overrides))), code);
        assert.deepEqual(await counts(), before);
      });
    }

    it('accepts the seat boundaries 1 and 4, counting the creator as filled', async () => {
      for (const seats of [1, 4]) {
        const id = await createRide(ids.alice, createArgs({ seats }));
        const summary = await getMyRide(ids.alice, id);
        assert.equal(summary.seats_limit, seats);
        assert.equal(Number(summary.filled_seats), 1);
      }
    });

    it('accepts an empty meeting point and note as not set', async () => {
      const id = await createRide(ids.alice, createArgs({ meetingPoint: '  ', notes: '' }));
      const summary = await getMyRide(ids.alice, id);
      assert.equal(summary.meeting_point, null);
      assert.equal(summary.notes, null);
    });
  });

  describe('visibility and seats', () => {
    let rideId;
    before(async () => {
      rideId = await createRide(ids.alice);
    });

    it('lets the creator read their ride and its audience', async () => {
      const rows = await as(ids.alice, (tx) =>
        tx.query('SELECT id, meeting_point FROM public.rides WHERE id = $1', [rideId]),
      );
      assert.equal(rows.rows.length, 1);
      const audience = await as(ids.alice, (tx) =>
        tx.query('SELECT community_id FROM public.ride_communities WHERE ride_id = $1', [rideId]),
      );
      assert.equal(audience.rows.length, 1);
    });

    it('does not leak the ride, audience, or meeting point to other users yet', async () => {
      // Bob is an active member of the audience community; discovery (Task 04) is not built.
      for (const user of [ids.bob, ids.carol]) {
        const rides = await as(user, (tx) =>
          tx.query('SELECT id FROM public.rides WHERE id = $1', [rideId]),
        );
        assert.equal(rides.rows.length, 0);
        const audience = await as(user, (tx) =>
          tx.query('SELECT ride_id FROM public.ride_communities WHERE ride_id = $1', [rideId]),
        );
        assert.equal(audience.rows.length, 0);
        const members = await as(user, (tx) =>
          tx.query('SELECT id FROM public.ride_members WHERE ride_id = $1', [rideId]),
        );
        assert.equal(members.rows.length, 0);
      }
    });

    it('does not count pending join requests as filled seats', async () => {
      await db.query(
        `INSERT INTO public.ride_requests (ride_id, user_id, origin, destination, ${TEST_PIN_COLUMNS}) VALUES ($1, $2, 'A', 'B', ${TEST_PIN_VALUES})`,
        [rideId, ids.bob],
      );
      const summary = await getMyRide(ids.alice, rideId);
      assert.equal(Number(summary.filled_seats), 1);
    });
  });
});
