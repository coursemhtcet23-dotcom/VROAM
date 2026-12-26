// Changelog 009 (Task 08): actual fare entry and fare allocation — exact paise arithmetic,
// the Figma ₹684 distance example, equal-split remainders, one- and four-person rides,
// missing/zero distances, fare boundaries, authorization with separate users, idempotent
// retries, and immutable snapshots after a payment is reported. Run with `npm run test:db`
// (no Docker; see harness.mjs). Concurrent duplicate finalization on a real server is in
// concurrency.pgtest.mjs (`npm run test:db:pg`).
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
const task08 = changesets.filter((cs) => cs.file.endsWith('009-fare-calculation.sql'));
const MAX_FARE_PAISE = 9_999_999_999;

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  eve: '00000000-0000-4000-8000-00000000000e', // community member, never on the ride
  a: '40000000-0000-4000-8000-00000000000a',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('changelog 009 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const privileges = async () =>
    (
      await db.query(
        `SELECT has_table_privilege('authenticated', 'public.ride_fares', 'SELECT') AS fares,
                has_table_privilege('authenticated', 'public.fare_shares', 'INSERT') AS shares`,
      )
    ).rows[0];

  it('applies, rolls back 009 (dropping functions and triggers, restoring privileges), and re-applies', async () => {
    assert.deepEqual(
      task08.map((cs) => cs.id),
      ['vroam:030-fare-table-privileges', 'vroam:031-fare-snapshot-immutability', 'vroam:032-fare-functions'],
    );
    await applyChangesets(db, changesets);
    assert.deepEqual(await privileges(), { fares: false, shares: false });

    await rollbackChangesets(db, task08);
    const fns = await db.query(
      `SELECT proname FROM pg_proc WHERE proname = ANY($1)`,
      [['allocate_ride_fare', 'preview_ride_fare', 'finalize_ride_fare', 'get_ride_fare', 'prevent_fare_snapshot_change']],
    );
    assert.equal(fns.rows.length, 0);
    // Only the 009 triggers; changelog 011 adds fare_shares_payment_due and changelog 023 the
    // live-update signal triggers, which stay applied.
    const triggers = await db.query(
      `SELECT tgname FROM pg_trigger WHERE tgname LIKE '%fare%' AND tgname <> 'fare_shares_payment_due'
         AND tgname NOT LIKE '%\\_live\\_signal'`,
    );
    assert.equal(triggers.rows.length, 0);
    assert.deepEqual(await privileges(), { fares: true, shares: true });

    await applyChangesets(db, task08);
    assert.deepEqual(await privileges(), { fares: false, shares: false });
  });
});

describe('fare calculation (changelog 009)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const call = (userId, sql, params) => as(userId, (tx) => tx.query(sql, params));

  const createRide = (userId, { seats = 4 } = {}) =>
    call(userId, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) AS id', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(3),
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
  const accept = async (rideId, userId) => {
    const requestId = await request(userId, rideId);
    const status = await call(ids.cara, 'SELECT public.respond_to_join_request($1, true) AS s', [requestId]);
    assert.equal(status.rows[0].s, 'accepted');
  };
  const start = (userId, ride) =>
    call(userId, 'SELECT public.start_ride($1) AS s', [ride]).then((r) => r.rows[0].s);
  /** A started ride with the given riders (in joining order after the creator). */
  const startedRide = async (riders, opts) => {
    const ride = await createRide(ids.cara, opts);
    for (const rider of riders) await accept(ride, rider);
    assert.equal(await start(ids.cara, ride), 'in_progress');
    return ride;
  };
  /**
   * Distance split can't be chosen when posting yet (decision log #5), so these fixtures set
   * the method and recorded distances directly as the database owner.
   */
  const useDistances = async (ride, distances) => {
    await db.query(`UPDATE public.rides SET split_method = 'distance' WHERE id = $1`, [ride]);
    for (const [userId, km] of Object.entries(distances)) {
      await db.query(
        `UPDATE public.ride_members SET distance_km = $3 WHERE ride_id = $1 AND user_id = $2 AND status = 'active'`,
        [ride, userId, km],
      );
    }
  };

  const finalize = (userId, ride, paise) =>
    call(userId, 'SELECT public.finalize_ride_fare($1, $2) AS s', [ride, paise]).then((r) => r.rows[0].s);
  const preview = (userId, ride, paise) =>
    call(userId, 'SELECT * FROM public.preview_ride_fare($1, $2)', [ride, paise]).then((r) => r.rows);
  const fare = (userId, ride) =>
    call(userId, 'SELECT * FROM public.get_ride_fare($1)', [ride]).then((r) => r.rows);
  /** Amounts in participant order, as numbers of paise. */
  const amounts = (rows) => rows.map((r) => Number(r.amount_paise));

  const rideStatus = async (ride) =>
    (await db.query('SELECT status FROM public.rides WHERE id = $1', [ride])).rows[0].status;
  const fareRows = async (ride) =>
    (await db.query('SELECT * FROM public.ride_fares WHERE ride_id = $1', [ride])).rows;
  const shareRows = async (ride) =>
    (
      await db.query(
        `SELECT s.*, m.user_id FROM public.fare_shares s JOIN public.ride_members m ON m.id = s.ride_member_id
         WHERE s.ride_id = $1 ORDER BY (s.calculation_input ->> 'position')::int`,
        [ride],
      )
    ).rows;
  const notified = async (ride) =>
    (
      await db.query(
        `SELECT user_id FROM public.notifications WHERE type = 'fare_finalized' AND entity_id = $1 ORDER BY user_id`,
        [ride],
      )
    ).rows.map((r) => r.user_id);
  /** Display policy used by the app (fareDisplay.ts): nearest whole rupee, half up. */
  const displayRupees = (paise) => Math.floor((paise + 50) / 100);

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
        ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active'),
        ('${ids.a}', '${ids.eve}', 'active');
    `);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot call any fare function', async () => {
      const id = randomUUID();
      for (const sql of [
        `SELECT * FROM public.preview_ride_fare('${id}', 100)`,
        `SELECT public.finalize_ride_fare('${id}', 100)`,
        `SELECT * FROM public.get_ride_fare('${id}')`,
      ]) {
        assert.equal(await sqlStateOf(call(null, sql)), '42501', sql);
      }
    });

    it('nobody signed in can run the internal allocation or touch fare tables directly', async () => {
      for (const sql of [
        `SELECT * FROM public.allocate_ride_fare('${randomUUID()}', 100)`,
        'SELECT * FROM public.ride_fares',
        'SELECT * FROM public.fare_shares',
        `INSERT INTO public.ride_fares (ride_id, actual_fare, split_method, calculation_version, created_by)
         VALUES ('${randomUUID()}', 1, 'equal', 'x', '${ids.alice}')`,
      ]) {
        assert.equal(await sqlStateOf(call(ids.alice, sql)), '42501', sql);
      }
    });

    it('only the creator can preview or enter the fare', async () => {
      const ride = await startedRide([ids.alice]);
      for (const userId of [ids.alice, ids.eve]) {
        assert.equal(await sqlStateOf(preview(userId, ride, 68400)), 'VRR10');
        assert.equal(await sqlStateOf(finalize(userId, ride, 68400)), 'VRR10');
      }
      assert.equal((await fareRows(ride)).length, 0);
      assert.equal(await rideStatus(ride), 'in_progress');
    });

    it('the split is readable by the creator and riders who travelled, not by anyone else', async () => {
      const ride = await createRide(ids.cara);
      await accept(ride, ids.alice);
      await accept(ride, ids.dave);
      await accept(ride, ids.bob);
      // Bob leaves before the start, so he didn't travel.
      await call(ids.bob, 'SELECT public.leave_ride($1)', [ride]);
      await start(ids.cara, ride);
      assert.deepEqual(await fare(ids.cara, ride), [], 'no rows before the fare is entered');
      await finalize(ids.cara, ride, 50000);

      const caraView = await fare(ids.cara, ride);
      assert.deepEqual(
        caraView.map((r) => r.display_name),
        ['Cara Shah', 'Alice Iyer', 'Dave'],
      );
      const aliceView = await fare(ids.alice, ride);
      assert.deepEqual(
        aliceView.map((r) => r.is_viewer),
        [false, true, false],
      );
      // Every amount, but co-riders' names stay hidden from riders (decision log #7, #12).
      assert.deepEqual(
        aliceView.map((r) => [r.display_name, Number(r.amount_paise)]),
        [
          ['Cara Shah', 16667],
          ['Alice Iyer', 16667],
          [null, 16666],
        ],
      );
      for (const userId of [ids.bob, ids.eve]) {
        assert.equal(await sqlStateOf(fare(userId, ride)), 'VRR10');
      }
      // Public profile fields only: no phone or UPI ID in any column.
      assert.doesNotMatch(JSON.stringify(aliceView), /919888888888|okicici/);
      assert.deepEqual(Object.keys(aliceView[0]).sort(), [
        'amount_paise',
        'calculation_version',
        'display_name',
        'distance_hundredths',
        'fare_paise',
        'finalized',
        'is_creator',
        'is_viewer',
        'member_id',
        'photo_url',
        'share_position',
        'split_method',
        'total_distance_hundredths',
      ]);
    });
  });

  describe('lifecycle', () => {
    it('refuses the fare before start and on a cancelled ride', async () => {
      const open = await createRide(ids.cara);
      const locked = await createRide(ids.cara, { seats: 2 });
      await accept(locked, ids.alice);
      const cancelled = await createRide(ids.cara);
      await call(ids.cara, 'SELECT public.cancel_ride($1)', [cancelled]);
      for (const ride of [open, locked, cancelled]) {
        assert.equal(await sqlStateOf(preview(ids.cara, ride, 68400)), 'VRF02');
        assert.equal(await sqlStateOf(finalize(ids.cara, ride, 68400)), 'VRF02');
        assert.equal((await fareRows(ride)).length, 0);
      }
    });

    it('finalizing moves the ride to awaiting_settlement, notifies riders once, and creates no payments', async () => {
      const ride = await startedRide([ids.alice, ids.bob]);
      assert.equal(await finalize(ids.cara, ride, 68400), 'finalized');
      assert.equal(await rideStatus(ride), 'awaiting_settlement');
      assert.deepEqual(await notified(ride), [ids.alice, ids.bob].sort());
      const payments = await db.query(
        'SELECT count(*)::int AS n FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id WHERE s.ride_id = $1',
        [ride],
      );
      assert.equal(payments.rows[0].n, 0);
      // Lifecycle actions stay closed after the fare.
      assert.equal(await sqlStateOf(start(ids.cara, ride)), 'VRL01');
      assert.equal(await sqlStateOf(call(ids.cara, 'SELECT public.cancel_ride($1)', [ride])), 'VRL01');
      assert.equal(await sqlStateOf(preview(ids.cara, ride, 68400)), 'VRF03');
    });
  });

  describe('distance split', () => {
    it('₹684 across 7.23, 8.21 and 5.51 km is ₹236.05, ₹268.05 and ₹179.90 (displayed ₹236, ₹268, ₹180)', async () => {
      const ride = await startedRide([ids.alice, ids.bob]);
      await useDistances(ride, { [ids.cara]: '7.23', [ids.alice]: '8.21', [ids.bob]: '5.51' });

      const reviewed = await preview(ids.cara, ride, 68400);
      assert.equal(await finalize(ids.cara, ride, 68400), 'finalized');
      const stored = await fare(ids.cara, ride);

      // Exact shares 23605.35…, 26804.96…, 17989.69… paise: floors leave 2 paise, which go to
      // the two largest remainders (Alice .96, Bob .69).
      assert.deepEqual(amounts(stored), [23605, 26805, 17990]);
      assert.deepEqual(amounts(reviewed), amounts(stored), 'the review shows exactly what is stored');
      assert.equal(amounts(stored).reduce((a, b) => a + b, 0), 68400);
      assert.deepEqual(amounts(stored).map(displayRupees), [236, 268, 180]);
      // Owed to the creator: only the non-creator shares (₹447.95, displayed ₹448).
      const owed = stored.filter((r) => !r.is_creator).reduce((sum, r) => sum + Number(r.amount_paise), 0);
      assert.equal(owed, 44795);
      assert.equal(displayRupees(owed), 448);

      assert.deepEqual(
        stored.map((r) => [r.display_name, Number(r.distance_hundredths), Number(r.total_distance_hundredths)]),
        [
          ['Cara Shah', 723, 2095],
          ['Alice Iyer', 821, 2095],
          ['Bob Mehta', 551, 2095],
        ],
      );
      const [fareRow] = await fareRows(ride);
      assert.equal(fareRow.actual_fare, '684.00');
      assert.equal(fareRow.split_method, 'distance');
      assert.equal(fareRow.calculation_version, 'fare-v1');
      assert.equal(fareRow.created_by, ids.cara);

      const shares = await shareRows(ride);
      assert.deepEqual(
        shares.map((s) => [s.amount, s.distance_km]),
        [
          ['236.05', '7.23'],
          ['268.05', '8.21'],
          ['179.90', '5.51'],
        ],
      );
      assert.deepEqual(shares[1].calculation_input, {
        calculation_version: 'fare-v1',
        split_method: 'distance',
        fare_paise: 68400,
        participants: 3,
        position: 2,
        weight: 821,
        weight_unit: 'distance_km_hundredths',
        total_weight: 2095,
        distance_km: 8.21,
        base_paise: 26804,
        remainder: 2020,
        remainder_paise: 1,
        amount_paise: 26805,
        rounding: 'floor to paise; leftover paise to largest remainders, ties by participant order',
      });
    });

    for (const [label, distances] of [
      ['a rider has no recorded distance', (c, a) => ({ [c]: '7.23', [a]: null })],
      ['a rider’s distance is zero', (c, a) => ({ [c]: '7.23', [a]: '0' })],
      ['every distance is zero', (c, a) => ({ [c]: '0', [a]: '0' })],
    ]) {
      it(`is refused with nothing written when ${label}`, async () => {
        const ride = await startedRide([ids.alice]);
        await useDistances(ride, distances(ids.cara, ids.alice));
        assert.equal(await sqlStateOf(preview(ids.cara, ride, 68400)), 'VRF04');
        assert.equal(await sqlStateOf(finalize(ids.cara, ride, 68400)), 'VRF04');
        assert.equal((await fareRows(ride)).length, 0);
        assert.equal((await shareRows(ride)).length, 0);
        assert.equal(await rideStatus(ride), 'in_progress');
        assert.deepEqual(await notified(ride), []);
      });
    }

    it('negative distances can’t be recorded at all', async () => {
      const ride = await startedRide([]);
      assert.equal(await sqlStateOf(useDistances(ride, { [ids.cara]: '-1' })), '23514');
    });
  });

  describe('equal split', () => {
    it('four people: ₹100.03 leaves 3 paise for the first three in joining order', async () => {
      const ride = await startedRide([ids.alice, ids.bob, ids.dave]);
      assert.equal(await finalize(ids.cara, ride, 10003), 'finalized');
      const stored = await fare(ids.cara, ride);
      assert.deepEqual(amounts(stored), [2501, 2501, 2501, 2500]);
      assert.deepEqual(
        stored.map((r) => r.display_name),
        ['Cara Shah', 'Alice Iyer', 'Bob Mehta', 'Dave'],
      );
      assert.deepEqual(
        stored.map((r) => [r.distance_hundredths, r.total_distance_hundredths]),
        [
          [null, null],
          [null, null],
          [null, null],
          [null, null],
        ],
      );
      const shares = await shareRows(ride);
      assert.deepEqual(
        shares.map((s) => [s.calculation_input.weight_unit, s.calculation_input.remainder_paise]),
        [
          ['equal', 1],
          ['equal', 1],
          ['equal', 1],
          ['equal', 0],
        ],
      );
    });

    it('three people: ₹100 is ₹33.34, ₹33.33, ₹33.33', async () => {
      const ride = await startedRide([ids.alice, ids.bob]);
      await finalize(ids.cara, ride, 10000);
      assert.deepEqual(amounts(await fare(ids.cara, ride)), [3334, 3333, 3333]);
    });

    it('one person: the creator’s share is the whole fare and nobody is notified', async () => {
      const ride = await startedRide([]);
      await finalize(ids.cara, ride, 68400);
      const stored = await fare(ids.cara, ride);
      assert.deepEqual(amounts(stored), [68400]);
      assert.equal(stored[0].is_creator, true);
      assert.deepEqual(await notified(ride), []);
    });
  });

  describe('fare amount', () => {
    for (const paise of [0, -1, null, MAX_FARE_PAISE + 1]) {
      it(`refuses ${paise} paise with nothing written`, async () => {
        const ride = await startedRide([ids.alice]);
        assert.equal(await sqlStateOf(preview(ids.cara, ride, paise)), 'VRF01');
        assert.equal(await sqlStateOf(finalize(ids.cara, ride, paise)), 'VRF01');
        assert.equal((await fareRows(ride)).length, 0);
        assert.equal(await rideStatus(ride), 'in_progress');
      });
    }

    it('accepts the lowest fare, 1 paisa, across four people', async () => {
      const ride = await startedRide([ids.alice, ids.bob, ids.dave]);
      await finalize(ids.cara, ride, 1);
      assert.deepEqual(amounts(await fare(ids.cara, ride)), [1, 0, 0, 0]);
    });

    it('accepts the highest fare the schema can store, exactly', async () => {
      const ride = await startedRide([ids.alice, ids.bob]);
      await finalize(ids.cara, ride, MAX_FARE_PAISE);
      const stored = await fare(ids.cara, ride);
      assert.deepEqual(amounts(stored), [3_333_333_333, 3_333_333_333, 3_333_333_333]);
      assert.equal((await fareRows(ride))[0].actual_fare, '99999999.99');
    });
  });

  describe('retries and immutability', () => {
    it('a retry with the same amount writes nothing new; a different amount is refused', async () => {
      const ride = await startedRide([ids.alice, ids.bob]);
      assert.equal(await finalize(ids.cara, ride, 68400), 'finalized');
      const before = await shareRows(ride);
      assert.equal(await finalize(ids.cara, ride, 68400), 'already_finalized');
      assert.equal(await sqlStateOf(finalize(ids.cara, ride, 70000)), 'VRF03');
      assert.equal((await fareRows(ride)).length, 1);
      assert.deepEqual(await shareRows(ride), before);
      assert.deepEqual(await notified(ride), [ids.alice, ids.bob].sort(), 'notified once');
    });

    it('fare snapshots can’t be updated, deleted or truncated, even by the owner after a payment report', async () => {
      const ride = await startedRide([ids.alice]);
      await finalize(ids.cara, ride, 68400);
      const [, aliceShare] = await shareRows(ride);
      await db.query(
        `INSERT INTO public.payments (fare_share_id, payer_id, receiver_id, method, status, reported_at)
         VALUES ($1, $2, $3, 'upi', 'payer_reported', now())`,
        [aliceShare.id, ids.alice, ids.cara],
      );
      const before = await shareRows(ride);

      for (const sql of [
        `UPDATE public.fare_shares SET amount = 0 WHERE ride_id = '${ride}'`,
        `DELETE FROM public.fare_shares WHERE ride_id = '${ride}'`,
        `UPDATE public.ride_fares SET actual_fare = 1 WHERE ride_id = '${ride}'`,
        `DELETE FROM public.ride_fares WHERE ride_id = '${ride}'`,
        'TRUNCATE public.fare_shares CASCADE',
        'TRUNCATE public.ride_fares CASCADE',
      ]) {
        assert.equal(await sqlStateOf(db.query(sql)), 'VRF05', sql);
      }
      assert.equal(await sqlStateOf(finalize(ids.cara, ride, 70000)), 'VRF03');
      assert.deepEqual(await shareRows(ride), before);
      assert.equal((await fareRows(ride))[0].actual_fare, '684.00');
    });
  });
});
