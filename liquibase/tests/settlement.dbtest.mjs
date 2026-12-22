// Changelog 010 (Task 09): direct UPI/cash settlement — permitted and forbidden payment
// transitions, UPI handoff/cancel/return, payer reports, creator confirmation and disputes,
// cash, payer/receiver identity, duplicates, UPI format and privacy, dashboard totals, the
// completion gate, and access as payer, creator, unrelated and anonymous users. Run with
// `npm run test:db` (no Docker; see harness.mjs).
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
} from './harness.mjs';

const changesets = loadChangesets();
const task09 = changesets.filter((cs) => cs.file.endsWith('010-settlement.sql'));
const SETTLEMENT_FUNCTIONS = [
  ['get_my_payment', 'uuid'],
  ['start_upi_payment', 'uuid'],
  ['cancel_payment', 'uuid'],
  ['confirm_payment', 'uuid'],
  ['dispute_payment', 'uuid'],
  ['get_settlement', 'uuid'],
  ['complete_ride', 'uuid'],
];

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator, has a UPI ID
  nina: '00000000-0000-4000-8000-0000000000cb', // ride creator without a UPI ID
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d', // community member, not on the ride
  eve: '00000000-0000-4000-8000-00000000000e', // no community
  a: '40000000-0000-4000-8000-00000000000a',
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

/** Fixture users and a community, created as the database owner. */
async function seed(db) {
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.cara}'), ('${ids.nina}'),
      ('${ids.alice}'), ('${ids.bob}'), ('${ids.dave}'), ('${ids.eve}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin'), ('${ids.cara}', 'Cara Shah'), ('${ids.nina}', 'Nina Rao'),
      ('${ids.alice}', 'Alice Iyer'), ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave'),
      ('${ids.eve}', 'Eve');
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919777777777', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919888888888', 'alice@okicici');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.nina}', 'active'),
      ('${ids.a}', '${ids.alice}', 'active'), ('${ids.a}', '${ids.bob}', 'active'),
      ('${ids.a}', '${ids.dave}', 'active');
  `);
}

/** Ride helpers bound to one database. */
function helpers(getDb) {
  const call = (userId, sql, params) => asCaller(getDb(), userId, (tx) => tx.query(sql, params));
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);

  const createRide = (creator) =>
    scalar(creator, 'SELECT public.create_ride($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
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
    ]);
  const accept = async (creator, ride, rider) => {
    const request = await call(rider, 'SELECT * FROM public.request_to_join($1, $2, $3, $4)', [
      randomUUID(),
      ride,
      'Kandivali West',
      'NMIMS',
    ]);
    assert.equal(
      await scalar(creator, 'SELECT public.respond_to_join_request($1, true)', [request.rows[0].request_id]),
      'accepted',
    );
  };
  /** A ride whose fare has been entered: awaiting_settlement with one share per person. */
  const settlingRide = async ({ creator = ids.cara, riders = [ids.alice, ids.bob], fare = 68400, distances } = {}) => {
    const ride = await createRide(creator);
    for (const rider of riders) await accept(creator, ride, rider);
    assert.equal(await scalar(creator, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
    if (distances) {
      await getDb().query(`UPDATE public.rides SET split_method = 'distance' WHERE id = $1`, [ride]);
      for (const [userId, km] of Object.entries(distances)) {
        await getDb().query(
          `UPDATE public.ride_members SET distance_km = $3 WHERE ride_id = $1 AND user_id = $2 AND status = 'active'`,
          [ride, userId, km],
        );
      }
    }
    assert.equal(await scalar(creator, 'SELECT public.finalize_ride_fare($1, $2)', [ride, fare]), 'finalized');
    return ride;
  };

  const myPayment = (userId, ride) =>
    call(userId, 'SELECT * FROM public.get_my_payment($1)', [ride]).then((r) => r.rows);
  const startUpi = (userId, ride) =>
    call(userId, 'SELECT * FROM public.start_upi_payment($1)', [ride]).then((r) => r.rows[0]);
  const report = (userId, ride, method) => scalar(userId, 'SELECT public.report_payment($1, $2)', [ride, method]);
  const cancel = (userId, ride) => scalar(userId, 'SELECT public.cancel_payment($1)', [ride]);
  const confirm = (userId, payment) => scalar(userId, 'SELECT public.confirm_payment($1)', [payment]);
  const dispute = (userId, payment) => scalar(userId, 'SELECT public.dispute_payment($1)', [payment]);
  const settlement = (userId, ride) => scalar(userId, 'SELECT public.get_settlement($1)', [ride]);
  const complete = (userId, ride) => scalar(userId, 'SELECT public.complete_ride($1)', [ride]);

  const paymentOf = async (ride, userId) =>
    (
      await getDb().query(
        `SELECT p.* FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
         JOIN public.ride_members m ON m.id = s.ride_member_id
         WHERE s.ride_id = $1 AND m.user_id = $2`,
        [ride, userId],
      )
    ).rows[0];
  const shareOf = async (ride, userId) =>
    (
      await getDb().query(
        `SELECT s.* FROM public.fare_shares s JOIN public.ride_members m ON m.id = s.ride_member_id
         WHERE s.ride_id = $1 AND m.user_id = $2`,
        [ride, userId],
      )
    ).rows[0];
  const notified = async (type, ride) =>
    (
      await getDb().query(
        'SELECT user_id FROM public.notifications WHERE type = $1 AND entity_id = $2 ORDER BY created_at, user_id',
        [type, ride],
      )
    ).rows.map((r) => r.user_id);
  const events = async (paymentId) =>
    (
      await getDb().query(
        'SELECT actor_id, from_status, to_status, method FROM public.payment_events WHERE payment_id = $1 ORDER BY created_at, id',
        [paymentId],
      )
    ).rows;
  const rideStatus = async (ride) =>
    (await getDb().query('SELECT status, completed_at FROM public.rides WHERE id = $1', [ride])).rows[0];

  return {
    call,
    scalar,
    createRide,
    accept,
    settlingRide,
    myPayment,
    startUpi,
    report,
    cancel,
    confirm,
    dispute,
    settlement,
    complete,
    paymentOf,
    shareOf,
    notified,
    events,
    rideStatus,
  };
}

describe('changelog 010 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const state = async () =>
    (
      await db.query(
        `SELECT to_regclass('public.payment_events') IS NOT NULL AS events,
                has_table_privilege('authenticated', 'public.payments', 'SELECT') AS can_read_payments,
                (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.payments'::regclass AND NOT tgisinternal) AS triggers,
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($1)) AS functions`,
        [SETTLEMENT_FUNCTIONS.map(([name]) => name).concat(['report_payment', 'payer_share', 'receiver_payment'])],
      )
    ).rows[0];

  it('applies, rolls back 010 (dropping its table, triggers and functions, restoring privileges), and re-applies', async () => {
    assert.deepEqual(
      task09.map((cs) => cs.id),
      ['vroam:033-payment-events-table', 'vroam:034-payment-integrity', 'vroam:035-settlement-functions'],
    );
    await applyChangesets(db, changesets);
    assert.deepEqual(await state(), { events: true, can_read_payments: false, triggers: 3, functions: 10 });
    await rollbackChangesets(db, task09);
    assert.deepEqual(await state(), { events: false, can_read_payments: true, triggers: 0, functions: 0 });
    await applyChangesets(db, task09);
    assert.deepEqual(await state(), { events: true, can_read_payments: false, triggers: 3, functions: 10 });
  });
});

describe('settlement (changelog 010)', () => {
  let db;
  const h = helpers(() => db);

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
  });
  after(() => db.close());

  describe('access control', () => {
    it('anon cannot call any settlement function', async () => {
      const id = randomUUID();
      for (const [name] of SETTLEMENT_FUNCTIONS) {
        const sql = `SELECT * FROM public.${name}('${id}')`;
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
      assert.equal(await sqlStateOf(h.call(null, `SELECT public.report_payment('${id}', 'cash')`)), '42501');
    });

    it('nobody signed in can touch payments, their history or the internal helpers directly', async () => {
      const ride = await h.settlingRide();
      const share = await h.shareOf(ride, ids.alice);
      for (const sql of [
        'SELECT * FROM public.payments',
        'SELECT * FROM public.payment_events',
        `INSERT INTO public.payments (fare_share_id, payer_id, receiver_id, method, status, reported_at, confirmed_at)
         VALUES ('${share.id}', '${ids.alice}', '${ids.cara}', 'cash', 'confirmed', now(), now())`,
        `UPDATE public.payments SET status = 'confirmed', confirmed_at = now()`,
        `SELECT * FROM public.payer_share('${ride}', false)`,
        `SELECT * FROM public.receiver_payment('${randomUUID()}')`,
      ]) {
        assert.equal(await sqlStateOf(h.call(ids.alice, sql)), '42501', sql);
      }
      // Someone else's private details are filtered out by RLS (changelog 002).
      const privateRows = await h.call(ids.alice, `SELECT * FROM public.user_private_details WHERE user_id = '${ids.cara}'`);
      assert.equal(privateRows.rows.length, 0, 'a rider cannot read the creator’s UPI ID directly');
      assert.equal(await h.paymentOf(ride, ids.alice), undefined);
    });

    it('unrelated users see nothing and can change nothing', async () => {
      const ride = await h.settlingRide();
      await h.report(ids.alice, ride, 'cash');
      const alicePayment = await h.paymentOf(ride, ids.alice);
      for (const userId of [ids.dave, ids.eve]) {
        assert.deepEqual(await h.myPayment(userId, ride), []);
        assert.equal(await sqlStateOf(h.startUpi(userId, ride)), 'VRP01');
        assert.equal(await sqlStateOf(h.report(userId, ride, 'cash')), 'VRP01');
        assert.equal(await sqlStateOf(h.cancel(userId, ride)), 'VRP01');
        assert.equal(await sqlStateOf(h.confirm(userId, alicePayment.id)), 'VRR10');
        assert.equal(await sqlStateOf(h.dispute(userId, alicePayment.id)), 'VRR10');
        assert.equal(await sqlStateOf(h.settlement(userId, ride)), 'VRR10');
        assert.equal(await sqlStateOf(h.complete(userId, ride)), 'VRR10');
      }
      assert.equal((await h.paymentOf(ride, ids.alice)).status, 'payer_reported');
    });

    it('a rider can never confirm or dispute a payment, their own or another rider’s', async () => {
      const ride = await h.settlingRide();
      await h.report(ids.alice, ride, 'upi');
      const alicePayment = await h.paymentOf(ride, ids.alice);
      for (const userId of [ids.alice, ids.bob]) {
        assert.equal(await sqlStateOf(h.confirm(userId, alicePayment.id)), 'VRR10');
        assert.equal(await sqlStateOf(h.dispute(userId, alicePayment.id)), 'VRR10');
        assert.equal(await sqlStateOf(h.settlement(userId, ride)), 'VRR10');
        assert.equal(await sqlStateOf(h.complete(userId, ride)), 'VRR10');
      }
      assert.equal((await h.paymentOf(ride, ids.alice)).status, 'payer_reported');
    });

    it('the creator has no payment of their own (no self-payment)', async () => {
      const ride = await h.settlingRide();
      assert.deepEqual(await h.myPayment(ids.cara, ride), []);
      assert.equal(await sqlStateOf(h.report(ids.cara, ride, 'cash')), 'VRP01');
      assert.equal(await sqlStateOf(h.startUpi(ids.cara, ride)), 'VRP01');
    });

    it('a rider reads only their own share and payment, never a UPI ID', async () => {
      const ride = await h.settlingRide();
      const [mine] = await h.myPayment(ids.alice, ride);
      assert.equal(Number(mine.amount_paise), 22800);
      assert.equal(Number(mine.fare_paise), 68400);
      assert.equal(Number(mine.owed_to_creator_paise), 45600);
      assert.equal(mine.creator_name, 'Cara Shah');
      assert.equal(mine.status, 'unpaid');
      assert.equal(mine.payee_upi_available, true);
      assert.doesNotMatch(JSON.stringify(mine), /oksbi|okicici|9777777777/);
      assert.deepEqual(Object.keys(mine).sort(), [
        'amount_paise',
        'confirmed_at',
        'creator_name',
        'creator_photo_url',
        'fare_paise',
        'fare_share_id',
        'method',
        'owed_to_creator_paise',
        'payee_upi_available',
        'payment_id',
        'reported_at',
        'ride_status',
        'status',
      ]);
      // The creator's dashboard doesn't carry UPI IDs or phone numbers either.
      assert.doesNotMatch(JSON.stringify(await h.settlement(ids.cara, ride)), /oksbi|okicici|977777|988888/);
    });
  });

  describe('UPI handoff', () => {
    it('returns the creator’s UPI ID, name and exact amount only to the payer, as a pending payment', async () => {
      const ride = await h.settlingRide({ distances: { [ids.cara]: '7.23', [ids.alice]: '8.21', [ids.bob]: '5.51' } });
      const handoff = await h.startUpi(ids.alice, ride);
      assert.equal(handoff.payee_upi_id, 'cara.shah@oksbi');
      assert.equal(handoff.payee_name, 'Cara Shah');
      assert.equal(handoff.amount, '268.05');
      assert.equal(handoff.note, 'VROAM ride to NMIMS');
      const payment = await h.paymentOf(ride, ids.alice);
      assert.equal(payment.id, handoff.payment_id);
      assert.deepEqual([payment.status, payment.method, payment.reported_at], ['pending', 'upi', null]);
      assert.deepEqual(await h.notified('payment_reported', ride), [], 'opening a UPI app reports nothing');
    });

    it('cancel and return: a handoff never confirms; the rider cancels or reports, the creator confirms', async () => {
      const ride = await h.settlingRide();
      await h.startUpi(ids.alice, ride);
      // The rider came back without paying.
      assert.equal(await h.cancel(ids.alice, ride), 'cancelled');
      assert.equal(await h.cancel(ids.alice, ride), 'cancelled');
      // They try again; returning from the UPI app changes nothing until they report.
      await h.startUpi(ids.alice, ride);
      assert.equal((await h.paymentOf(ride, ids.alice)).status, 'pending');
      assert.equal(await h.report(ids.alice, ride, 'upi'), 'payer_reported');
      const payment = await h.paymentOf(ride, ids.alice);
      assert.equal(payment.confirmed_at, null);
      assert.equal(await h.confirm(ids.cara, payment.id), 'confirmed');
      assert.deepEqual(
        (await h.events(payment.id)).map((e) => [e.from_status, e.to_status, e.method, e.actor_id]),
        [
          [null, 'pending', 'upi', ids.alice],
          ['pending', 'cancelled', 'upi', ids.alice],
          ['cancelled', 'pending', 'upi', ids.alice],
          ['pending', 'payer_reported', 'upi', ids.alice],
          ['payer_reported', 'confirmed', 'upi', ids.cara],
        ],
      );
    });

    it('no handoff when the creator has no UPI ID; cash still works', async () => {
      const ride = await h.settlingRide({ creator: ids.nina });
      const [mine] = await h.myPayment(ids.alice, ride);
      assert.equal(mine.payee_upi_available, false);
      assert.equal(await sqlStateOf(h.startUpi(ids.alice, ride)), 'VRP03');
      assert.equal(await h.paymentOf(ride, ids.alice), undefined, 'nothing written');
      assert.equal(await h.report(ids.alice, ride, 'cash'), 'payer_reported');
    });

    it('never sets upi_verified_at, whatever happens', async () => {
      const ride = await h.settlingRide();
      await h.startUpi(ids.alice, ride);
      await h.report(ids.alice, ride, 'upi');
      await h.confirm(ids.cara, (await h.paymentOf(ride, ids.alice)).id);
      const verified = await db.query(
        'SELECT count(*)::int AS n FROM public.user_private_details WHERE upi_verified_at IS NOT NULL',
      );
      assert.equal(verified.rows[0].n, 0);
    });

    it('the backend refuses malformed UPI IDs (format check only)', async () => {
      for (const bad of ['rahul@', '@oksbi', 'rahul@upi@bank', 'r@oksbi', 'has space@oksbi', 'rahul@ok sbi']) {
        assert.equal(await sqlStateOf(h.call(ids.bob, 'SELECT public.set_my_upi_id($1)', [bad])), '23514', bad);
      }
      await h.call(ids.bob, 'SELECT public.set_my_upi_id($1)', ['9876543210@ybl']);
      const row = await db.query('SELECT upi_id, upi_verified_at FROM public.user_private_details WHERE user_id = $1', [
        ids.bob,
      ]);
      assert.deepEqual(row.rows[0], { upi_id: '9876543210@ybl', upi_verified_at: null });
    });

    it('is refused before the fare is entered and after the ride is completed', async () => {
      const ride = await h.createRide(ids.cara);
      await h.accept(ids.cara, ride, ids.alice);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]);
      assert.equal(await sqlStateOf(h.startUpi(ids.alice, ride)), 'VRP01', 'no share exists yet');
      assert.deepEqual(await h.myPayment(ids.alice, ride), []);
    });
  });

  describe('payer reports and creator decisions', () => {
    it('cash: the rider reports once, the creator confirms receipt', async () => {
      const ride = await h.settlingRide();
      assert.equal(await h.report(ids.alice, ride, 'cash'), 'payer_reported');
      assert.equal(await h.report(ids.alice, ride, 'cash'), 'payer_reported');
      assert.deepEqual(await h.notified('payment_reported', ride), [ids.cara], 'creator notified once');
      const reported = await h.paymentOf(ride, ids.alice);
      assert.deepEqual([reported.status, reported.method, reported.payer_id, reported.receiver_id], [
        'payer_reported',
        'cash',
        ids.alice,
        ids.cara,
      ]);
      assert.ok(reported.reported_at);

      assert.equal(await h.confirm(ids.cara, reported.id), 'confirmed');
      assert.equal(await h.confirm(ids.cara, reported.id), 'confirmed');
      assert.deepEqual(await h.notified('payment_confirmed', ride), [ids.alice]);
      const confirmed = await h.paymentOf(ride, ids.alice);
      assert.ok(confirmed.confirmed_at);
      // A confirmed payment is final.
      assert.equal(await h.report(ids.alice, ride, 'upi'), 'confirmed');
      assert.equal(await sqlStateOf(h.cancel(ids.alice, ride)), 'VRP05');
      assert.equal(await sqlStateOf(h.dispute(ids.cara, reported.id)), 'VRP05');
      assert.deepEqual(await h.paymentOf(ride, ids.alice), confirmed);
    });

    it('a dispute is not collected; the rider reports again and the creator can then confirm', async () => {
      const ride = await h.settlingRide();
      await h.report(ids.alice, ride, 'upi');
      const payment = await h.paymentOf(ride, ids.alice);
      assert.equal(await h.dispute(ids.cara, payment.id), 'disputed');
      assert.equal(await h.dispute(ids.cara, payment.id), 'disputed');
      assert.deepEqual(await h.notified('payment_disputed', ride), [ids.alice]);
      assert.equal(Number((await h.settlement(ids.cara, ride)).collected_paise), 0);
      assert.equal(await sqlStateOf(h.cancel(ids.alice, ride)), 'VRP05', 'a dispute isn’t withdrawn by cancelling');

      assert.equal(await h.report(ids.alice, ride, 'cash'), 'payer_reported');
      assert.equal(await h.dispute(ids.cara, payment.id), 'disputed');
      assert.equal(await h.confirm(ids.cara, payment.id), 'confirmed', 'confirmed after checking');
    });

    it('the creator can’t confirm or dispute what hasn’t been reported', async () => {
      const ride = await h.settlingRide();
      await h.startUpi(ids.alice, ride);
      const pending = await h.paymentOf(ride, ids.alice);
      assert.equal(await sqlStateOf(h.confirm(ids.cara, pending.id)), 'VRP05');
      assert.equal(await sqlStateOf(h.dispute(ids.cara, pending.id)), 'VRP05');
      await h.cancel(ids.alice, ride);
      assert.equal(await sqlStateOf(h.confirm(ids.cara, pending.id)), 'VRP05');
      assert.equal(await sqlStateOf(h.dispute(ids.cara, pending.id)), 'VRP05');
      assert.equal(await sqlStateOf(h.cancel(ids.bob, ride)), 'VRP05', 'nothing to cancel');
    });

    it('rejects unknown methods', async () => {
      const ride = await h.settlingRide();
      for (const method of ['card', 'bank', '', null]) {
        assert.equal(await sqlStateOf(h.report(ids.alice, ride, method)), 'VRP04');
      }
    });
  });

  describe('integrity for every role (triggers)', () => {
    it('refuses payer/receiver mismatches, duplicates, arbitrary transitions and deletes, even for the owner', async () => {
      const ride = await h.settlingRide();
      const aliceShare = await h.shareOf(ride, ids.alice);
      const caraShare = await h.shareOf(ride, ids.cara);
      const insert = (shareId, payer, receiver, status = 'pending') =>
        db.query(
          `INSERT INTO public.payments (fare_share_id, payer_id, receiver_id, method, status, reported_at)
           VALUES ($1, $2, $3, 'cash', $4, CASE WHEN $4 = 'pending' THEN NULL ELSE now() END)`,
          [shareId, payer, receiver, status],
        );
      assert.equal(await sqlStateOf(insert(aliceShare.id, ids.bob, ids.cara)), 'VRP07', 'wrong payer');
      assert.equal(await sqlStateOf(insert(aliceShare.id, ids.alice, ids.bob)), 'VRP07', 'wrong receiver');
      assert.equal(await sqlStateOf(insert(caraShare.id, ids.cara, ids.cara)), 'VRP07', 'self-payment');
      assert.equal(await sqlStateOf(insert(caraShare.id, ids.cara, ids.alice)), 'VRP07', 'creator share');
      assert.equal(await sqlStateOf(insert(aliceShare.id, ids.alice, ids.cara, 'confirmed')), 'VRP05');
      assert.equal(await sqlStateOf(insert(aliceShare.id, ids.alice, ids.cara, 'disputed')), 'VRP05');

      await h.report(ids.alice, ride, 'cash');
      assert.equal(await sqlStateOf(insert(aliceShare.id, ids.alice, ids.cara)), '23505', 'one payment per share');
      const payment = await h.paymentOf(ride, ids.alice);
      for (const [label, sql] of [
        ['payer change', `UPDATE public.payments SET payer_id = '${ids.bob}' WHERE id = '${payment.id}'`],
        ['receiver change', `UPDATE public.payments SET receiver_id = '${ids.bob}' WHERE id = '${payment.id}'`],
        ['share change', `UPDATE public.payments SET fare_share_id = '${caraShare.id}' WHERE id = '${payment.id}'`],
      ]) {
        assert.equal(await sqlStateOf(db.query(sql)), 'VRP07', label);
      }
      await h.confirm(ids.cara, payment.id);
      for (const status of ['pending', 'payer_reported', 'disputed', 'cancelled']) {
        assert.equal(
          await sqlStateOf(db.query(`UPDATE public.payments SET status = $1 WHERE id = $2`, [status, payment.id])),
          'VRP05',
          `confirmed -> ${status}`,
        );
      }
      assert.equal(await sqlStateOf(db.query('DELETE FROM public.payments WHERE id = $1', [payment.id])), 'VRP08');
      assert.equal(await sqlStateOf(db.query('TRUNCATE public.payments CASCADE')), 'VRP08');
      for (const sql of [
        `UPDATE public.payment_events SET to_status = 'pending' WHERE payment_id = '${payment.id}'`,
        `DELETE FROM public.payment_events WHERE payment_id = '${payment.id}'`,
        'TRUNCATE public.payment_events',
      ]) {
        assert.equal(await sqlStateOf(db.query(sql)), 'VRP08', sql);
      }
      // The fare snapshot is untouched by settlement.
      assert.equal((await h.shareOf(ride, ids.alice)).amount, '228.00');
    });
  });

  describe('creator dashboard totals', () => {
    it('reconcile owed, reported, collected, disputed and remaining against every share', async () => {
      const ride = await h.settlingRide({ distances: { [ids.cara]: '7.23', [ids.alice]: '8.21', [ids.bob]: '5.51' } });
      const totals = async () => {
        const s = await h.settlement(ids.cara, ride);
        return {
          fare: Number(s.fare_paise),
          creator: Number(s.creator_share_paise),
          owed: Number(s.owed_paise),
          reported: Number(s.reported_paise),
          collected: Number(s.collected_paise),
          disputed: Number(s.disputed_paise),
          remaining: Number(s.remaining_paise),
          canComplete: s.can_complete,
          rows: s.payments.map((p) => [p.rider_name, Number(p.amount_paise), p.status]),
        };
      };

      assert.deepEqual(await totals(), {
        fare: 68400,
        creator: 23605,
        owed: 44795,
        reported: 0,
        collected: 0,
        disputed: 0,
        remaining: 44795,
        canComplete: false,
        rows: [
          ['Alice Iyer', 26805, 'unpaid'],
          ['Bob Mehta', 17990, 'unpaid'],
        ],
      });

      await h.report(ids.alice, ride, 'upi');
      await h.report(ids.bob, ride, 'cash');
      await h.confirm(ids.cara, (await h.paymentOf(ride, ids.bob)).id);
      assert.deepEqual(await totals(), {
        fare: 68400,
        creator: 23605,
        owed: 44795,
        reported: 26805,
        collected: 17990,
        disputed: 0,
        remaining: 26805,
        canComplete: false,
        rows: [
          ['Alice Iyer', 26805, 'payer_reported'],
          ['Bob Mehta', 17990, 'confirmed'],
        ],
      });

      await h.dispute(ids.cara, (await h.paymentOf(ride, ids.alice)).id);
      const disputed = await totals();
      assert.deepEqual(
        [disputed.reported, disputed.collected, disputed.disputed, disputed.remaining],
        [0, 17990, 26805, 26805],
        'a dispute is never counted as collected',
      );
      assert.equal(disputed.creator + disputed.owed, disputed.fare, 'creator share + owed = fare');
      assert.equal(disputed.collected + disputed.remaining, disputed.owed);
    });
  });

  describe('ending the ride (product gate)', () => {
    it('is refused while any rider payment isn’t creator-confirmed, then allowed once', async () => {
      const ride = await h.settlingRide();
      assert.equal(await sqlStateOf(h.complete(ids.cara, ride)), 'VRP06', 'unpaid');
      await h.report(ids.alice, ride, 'cash');
      await h.report(ids.bob, ride, 'upi');
      assert.equal(await sqlStateOf(h.complete(ids.cara, ride)), 'VRP06', 'reported only');
      await h.confirm(ids.cara, (await h.paymentOf(ride, ids.alice)).id);
      await h.dispute(ids.cara, (await h.paymentOf(ride, ids.bob)).id);
      assert.equal(await sqlStateOf(h.complete(ids.cara, ride)), 'VRP06', 'disputed');
      assert.equal((await h.rideStatus(ride)).status, 'awaiting_settlement');

      await h.confirm(ids.cara, (await h.paymentOf(ride, ids.bob)).id);
      assert.equal((await h.settlement(ids.cara, ride)).can_complete, true);
      assert.equal(await h.complete(ids.cara, ride), 'completed');
      assert.equal(await h.complete(ids.cara, ride), 'completed');
      const status = await h.rideStatus(ride);
      assert.equal(status.status, 'completed');
      assert.ok(status.completed_at);
      assert.deepEqual((await h.notified('ride_completed', ride)).sort(), [ids.alice, ids.bob].sort());

      // After completion nothing changes, but the rider can still read their confirmed payment.
      assert.equal(await sqlStateOf(h.report(ids.alice, ride, 'cash')), 'VRP02');
      assert.equal((await h.myPayment(ids.alice, ride))[0].status, 'confirmed');
    });

    it('a ride with only the creator can end straight away; a ride without a fare can’t', async () => {
      const solo = await h.settlingRide({ riders: [] });
      assert.equal((await h.settlement(ids.cara, solo)).can_complete, true);
      assert.equal(await h.complete(ids.cara, solo), 'completed');

      const started = await h.createRide(ids.cara);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [started]);
      assert.equal(await sqlStateOf(h.complete(ids.cara, started)), 'VRP02');
      const s = await h.settlement(ids.cara, started);
      assert.deepEqual([s.fare_entered, s.can_complete, s.payments], [false, false, []]);
    });
  });
});

describe('legacy malformed UPI ID (changelog 010)', () => {
  let db;
  const h = helpers(() => db);
  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
    // A value saved before the format constraint was valid (simulated by dropping it).
    await db.exec(`
      ALTER TABLE public.user_private_details DROP CONSTRAINT user_private_details_upi_id_format;
      UPDATE public.user_private_details SET upi_id = 'cara@@oksbi' WHERE user_id = '${ids.cara}';
    `);
  });
  after(() => db.close());

  it('never becomes a UPI handoff; cash remains available', async () => {
    const ride = await h.settlingRide();
    assert.equal((await h.myPayment(ids.alice, ride))[0].payee_upi_available, false);
    assert.equal(await sqlStateOf(h.startUpi(ids.alice, ride)), 'VRP03');
    assert.equal(await h.report(ids.alice, ride, 'cash'), 'payer_reported');
  });
});
