// Changelog 021 (VROAM-20 follow-up): get_payment_qr — the creator's own UPI ID and each unpaid
// rider's exact amount, for a payment QR on the creator's screen. Covers who may call it, which
// riders are listed, that it changes no payment, and apply/rollback/re-apply. Run with
// `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  clearContactDetails,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const changelog021 = changesets.filter((cs) => cs.file.endsWith('021-payment-qr.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator, has a UPI ID
  nina: '00000000-0000-4000-8000-0000000000cb', // ride creator without a UPI ID
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  carl: '00000000-0000-4000-8000-00000000000c',
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  a: '40000000-0000-4000-8000-00000000000a',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function seed(db) {
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.nina}'),
      ('${ids.alice}'), ('${ids.bob}'), ('${ids.carl}'), ('${ids.dave}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.nina}', 'Nina Rao'),
      ('${ids.alice}', 'Alice Iyer'), ('${ids.bob}', 'Bob Mehta'), ('${ids.carl}', 'Carl Dsouza'),
      ('${ids.dave}', 'Dave');
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919777777777', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919888888888', 'alice@okicici');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.nina}', 'active'),
      ('${ids.a}', '${ids.alice}', 'active'), ('${ids.a}', '${ids.bob}', 'active'),
      ('${ids.a}', '${ids.carl}', 'active'), ('${ids.a}', '${ids.dave}', 'active');
  `);
}

describe('changelog 021 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const exists = async () =>
    (await db.query(`SELECT to_regprocedure('public.get_payment_qr(uuid)') IS NOT NULL AS ok`)).rows[0].ok;

  it('applies, rolls back (dropping get_payment_qr) and re-applies', async () => {
    assert.deepEqual(
      changelog021.map((cs) => cs.id),
      ['vroam:073-get-payment-qr'],
    );
    await applyChangesets(db, changesets);
    assert.equal(await exists(), true);
    const grants = (
      await db.query(
        `SELECT has_function_privilege('authenticated', 'public.get_payment_qr(uuid)', 'EXECUTE') AS auth,
                has_function_privilege('anon', 'public.get_payment_qr(uuid)', 'EXECUTE') AS anon`,
      )
    ).rows[0];
    assert.deepEqual(grants, { auth: true, anon: false });
    await rollbackChangesets(db, changelog021);
    assert.equal(await exists(), false);
    await applyChangesets(db, changelog021);
    assert.equal(await exists(), true);
  });
});

describe('get_payment_qr (changelog 021)', () => {
  let db;
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const qr = (userId, ride) => call(userId, 'SELECT * FROM public.get_payment_qr($1)', [ride]).then((r) => r.rows);

  const createRide = (creator) =>
    scalar(creator, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(3),
      4,
      'cab',
      'equal',
      'Outside Gate 1',
      null,
      [ids.a],
      ...TEST_PINS,
    ]);
  const accept = async (creator, ride, rider) => {
    const request = await call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [
      randomUUID(),
      ride,
      'Kandivali West',
      'NMIMS',
      ...TEST_PINS,
    ]);
    assert.equal(
      await scalar(creator, 'SELECT public.respond_to_join_request($1, true)', [request.rows[0].request_id]),
      'accepted',
    );
  };
  /** A ride with its riders accepted and started; the fare is entered only when asked. */
  const startedRide = async ({ creator = ids.cara, riders = [ids.alice, ids.bob] } = {}) => {
    const ride = await createRide(creator);
    for (const rider of riders) await accept(creator, ride, rider);
    assert.equal(await scalar(creator, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
    return ride;
  };
  const settlingRide = async (options = {}) => {
    const ride = await startedRide(options);
    assert.equal(
      await scalar(options.creator ?? ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [ride, options.fare ?? 68400]),
      'finalized',
    );
    return ride;
  };
  const amountOf = async (ride, userId) =>
    (
      await db.query(
        `SELECT to_char(s.amount, 'FM9999999990.00') AS amount FROM public.fare_shares s
         JOIN public.ride_members m ON m.id = s.ride_member_id WHERE s.ride_id = $1 AND m.user_id = $2`,
        [ride, userId],
      )
    ).rows[0].amount;
  const paymentRows = async () =>
    (
      await db.query(
        `SELECT (SELECT count(*)::int FROM public.payments) AS payments,
                (SELECT count(*)::int FROM public.payment_events) AS events,
                (SELECT count(*)::int FROM public.notifications) AS notifications`,
      )
    ).rows[0];
  const paymentIdOf = async (ride, userId) =>
    (
      await db.query(
        `SELECT p.id FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
         JOIN public.ride_members m ON m.id = s.ride_member_id WHERE s.ride_id = $1 AND m.user_id = $2`,
        [ride, userId],
      )
    ).rows[0].id;

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
  });
  after(() => db.close());

  it('gives the creator their own UPI ID and every unpaid rider’s exact amount, in split order', async () => {
    const ride = await settlingRide({ riders: [ids.alice, ids.bob, ids.carl], fare: 1000 });
    const rows = await qr(ids.cara, ride);
    assert.deepEqual(
      rows.map((r) => r.rider_name),
      ['Alice Iyer', 'Bob Mehta', 'Carl Dsouza'],
    );
    for (const [row, rider] of [
      [rows[0], ids.alice],
      [rows[1], ids.bob],
      [rows[2], ids.carl],
    ]) {
      assert.equal(row.payee_upi_id, 'cara.shah@oksbi');
      assert.equal(row.payee_name, 'Cara Shah');
      assert.equal(row.note, 'VROAM ride share');
      assert.match(row.amount, /^\d+\.\d{2}$/);
      assert.equal(row.amount, await amountOf(ride, rider));
    }
    // The fare split's paise rounding is kept exactly (1000 split four ways).
    assert.deepEqual(
      rows.map((r) => r.amount),
      [await amountOf(ride, ids.alice), await amountOf(ride, ids.bob), await amountOf(ride, ids.carl)],
    );
  });

  it('lists only riders who still have to pay: unpaid, pending, cancelled or disputed', async () => {
    const ride = await settlingRide({ riders: [ids.alice, ids.bob, ids.carl] });
    // Alice opened the UPI handoff (pending) and then withdrew it (cancelled): still listed.
    await call(ids.alice, 'SELECT * FROM public.start_upi_payment($1)', [ride]);
    assert.deepEqual((await qr(ids.cara, ride)).map((r) => r.rider_name), ['Alice Iyer', 'Bob Mehta', 'Carl Dsouza']);
    assert.equal(await scalar(ids.alice, 'SELECT public.cancel_payment($1)', [ride]), 'cancelled');
    // Bob reports paying: left out while the creator checks.
    assert.equal(await scalar(ids.bob, 'SELECT public.report_payment($1, $2)', [ride, 'upi']), 'payer_reported');
    // Carl reports, the creator confirms: left out.
    assert.equal(await scalar(ids.carl, 'SELECT public.report_payment($1, $2)', [ride, 'cash']), 'payer_reported');
    assert.equal(
      await scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await paymentIdOf(ride, ids.carl)]),
      'confirmed',
    );
    assert.deepEqual((await qr(ids.cara, ride)).map((r) => r.rider_name), ['Alice Iyer']);
    // Bob's report is marked not received: listed again so he can pay.
    assert.equal(
      await scalar(ids.cara, 'SELECT public.dispute_payment($1)', [await paymentIdOf(ride, ids.bob)]),
      'disputed',
    );
    assert.deepEqual((await qr(ids.cara, ride)).map((r) => r.rider_name), ['Alice Iyer', 'Bob Mehta']);
  });

  it('returns no rows once nobody has to pay', async () => {
    const ride = await settlingRide({ riders: [ids.alice] });
    assert.equal(await scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'upi']), 'payer_reported');
    assert.deepEqual(await qr(ids.cara, ride), []);
  });

  it('changes no payment, payment event or notification', async () => {
    const ride = await settlingRide();
    const before = await paymentRows();
    assert.equal((await qr(ids.cara, ride)).length, 2);
    assert.deepEqual(await paymentRows(), before);
  });

  it('refuses riders, other members and people outside the ride (VRR10), and anon', async () => {
    const ride = await settlingRide();
    for (const userId of [ids.alice, ids.bob, ids.dave]) {
      assert.equal(await sqlStateOf(qr(userId, ride)), 'VRR10', userId);
    }
    assert.equal(await sqlStateOf(qr(null, ride)), '42501');
    assert.equal(await sqlStateOf(qr(ids.cara, randomUUID())), 'VRR10');
  });

  it('works only while the ride is awaiting settlement (VRP02)', async () => {
    const before = await createRide(ids.cara);
    assert.equal(await sqlStateOf(qr(ids.cara, before)), 'VRP02');
    const started = await startedRide();
    assert.equal(await sqlStateOf(qr(ids.cara, started)), 'VRP02');
    const done = await settlingRide({ riders: [ids.alice] });
    assert.equal(await scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [done, 'cash']), 'payer_reported');
    assert.equal(
      await scalar(ids.cara, 'SELECT public.confirm_payment($1)', [await paymentIdOf(done, ids.alice)]),
      'confirmed',
    );
    assert.equal(await scalar(ids.cara, 'SELECT public.complete_ride($1)', [done]), 'completed');
    assert.equal(await sqlStateOf(qr(ids.cara, done)), 'VRP02');
  });

  it('refuses a creator without a usable UPI ID (VRP03)', async () => {
    const ride = await settlingRide({ creator: ids.nina });
    // A creator who posted before UPI IDs were required (VROAM-25) and never added one.
    await clearContactDetails(db, ids.nina, { upi: true });
    assert.equal(await sqlStateOf(qr(ids.nina, ride)), 'VRP03');
    await db.query(`UPDATE public.user_private_details SET upi_id = 'nina.rao@okaxis' WHERE user_id = $1`, [ids.nina]);
    assert.deepEqual((await qr(ids.nina, ride)).map((r) => r.payee_upi_id), ['nina.rao@okaxis', 'nina.rao@okaxis']);
  });
});
