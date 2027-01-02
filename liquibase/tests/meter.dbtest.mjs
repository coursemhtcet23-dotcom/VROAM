// Changelog 025 (docs/METER_SPLIT_SPEC.md): paying for an auto as people get off. The split by
// stretch, who pays the driver and passing that on, late answers after it changed, corrections,
// the end of the ride, older app versions, access, and the apply/rollback round trip. Run with
// `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  clearContactDetails,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  TEST_PINS,
} from './harness.mjs';

// The app's own validator, so a response the app would refuse fails here too. Node runs the
// TypeScript itself but needs the extension that the app's imports leave out.
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('./') && context.parentURL?.endsWith('.ts') ? `${specifier}.ts` : specifier, context),
});
const { parseMeterRide } = await import('../../src/features/rides/meter.ts');

const changesets = loadChangesets();
const first = changesets.findIndex((cs) => cs.file.endsWith('025-pay-when-you-get-off.sql'));
const own = changesets.slice(first);

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c'; // creator
const D = '00000000-0000-4000-8000-00000000000d';
const EVE = '00000000-0000-4000-8000-00000000000e'; // not on any ride
const COMMUNITY = '40000000-0000-4000-8000-00000000000a';

describe('paying when you get off (changelog 025)', () => {
  let db;
  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await db.exec(`
      INSERT INTO auth.users (id) VALUES ('${A}'), ('${B}'), ('${C}'), ('${D}'), ('${EVE}');
      INSERT INTO public.profiles (id, display_name) VALUES
        ('${A}', 'Asha'), ('${B}', 'Bina'), ('${C}', 'Chirag'), ('${D}', 'Dev'), ('${EVE}', 'Eve');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by)
        VALUES ('${COMMUNITY}', 'Alpha', 'college', 'open', 'active', '${C}');
      INSERT INTO public.community_members (community_id, user_id, status)
        SELECT '${COMMUNITY}', id, 'active' FROM public.profiles;
    `);
  });
  after(() => db.close());

  const call = (user, sql, params) => asCaller(db, user, (tx) => tx.query(sql, params));
  const scalar = (user, sql, params) => call(user, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const view = async (user, ride) => {
    const data = await scalar(user, 'SELECT public.get_meter_ride($1)', [ride]);
    assert.ok(parseMeterRide(data), `the app refuses this response: ${JSON.stringify(data)}`);
    return data;
  };

  /** An accepted ride, creator first then riders in joining order; not started. */
  const newRide = async (riders) => {
    const ride = await scalar(
      C,
      'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
      [randomUUID(), 'Andheri', 'NMIMS', new Date(Date.now() + 3 * 3_600_000).toISOString(), 4, 'cab', 'equal', null, null, [COMMUNITY], ...TEST_PINS],
    );
    for (const rider of riders) {
      const request = await call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [
        randomUUID(), ride, 'Andheri', 'NMIMS', ...TEST_PINS,
      ]);
      await call(C, 'SELECT public.respond_to_join_request($1, true)', [request.rows[0].request_id]);
    }
    return ride;
  };
  const startedRide = async (riders) => {
    const ride = await newRide(riders);
    assert.equal(await scalar(C, 'SELECT public.start_ride_with_meter($1)', [ride]), 'in_progress');
    return ride;
  };
  const member = async (ride, user) =>
    (await rows(`SELECT id FROM public.ride_members WHERE ride_id = $1 AND user_id = $2 AND status = 'active'`, [ride, user]))[0].id;
  const members = (ride, users) => Promise.all(users.map((u) => member(ride, u)));
  const version = async (ride) => (await rows('SELECT version FROM public.meter_rides WHERE ride_id = $1', [ride]))[0].version;

  const stop = async (by, ride, rupees, off, { on = [], key = randomUUID(), at, estimated = false } = {}) =>
    scalar(by, 'SELECT public.record_meter_stop($1, $2, $3, $4, $5, $6, $7)', [
      ride, key, at ?? (await version(ride)), rupees * 100, await members(ride, off), await members(ride, on), estimated,
    ]);
  const handOver = async (by, ride, rupees, next, { also = [], agreed = false, key = randomUUID() } = {}) =>
    scalar(by, 'SELECT public.hand_over_collector($1, $2, $3, $4, $5, $6, $7)', [
      ride, key, await version(ride), rupees * 100, await members(ride, also), await member(ride, next), agreed,
    ]);
  const finish = async (by, ride, rupees, key = randomUUID()) =>
    scalar(by, 'SELECT public.finish_meter_ride($1, $2, $3, $4)', [ride, key, await version(ride), rupees * 100]);
  const correct = async (by, ride, rupees) =>
    call(by, 'SELECT public.correct_meter_stop($1, $2, $3)', [ride, await version(ride), rupees === null ? null : rupees * 100]);
  const propose = async (by, ride, who, agreed = false) =>
    scalar(by, 'SELECT public.propose_collector($1, $2, $3)', [ride, await member(ride, who), agreed]);
  const respond = (by, ride, accept) => scalar(by, 'SELECT public.respond_to_collector_role($1, $2)', [ride, accept]);
  const pay = (by, action, due, ...rest) =>
    scalar(by, `SELECT public.${action}($1${rest.length ? ', $2' : ''})`, [due, ...rest]);

  /** Open dues as 'from>to rupees status', e.g. 'A>C 30 unpaid'. */
  const names = { [A]: 'A', [B]: 'B', [C]: 'C', [D]: 'D' };
  const dues = async (ride, { all = false } = {}) =>
    (
      await rows(
        `SELECT id, from_user_id AS f, to_user_id AS t, (share_paise + passed_on_paise)::int AS p, status FROM public.meter_dues
         WHERE ride_id = $1 AND status <> 'replaced' ORDER BY created_at, id`,
        [ride],
      )
    )
      .filter((d) => all || d.status !== 'confirmed')
      .map((d) => `${names[d.f]}>${names[d.t]} ${d.p / 100} ${d.status}`)
      .sort();
  const dueId = async (ride, from) =>
    (
      await rows(
        `SELECT id FROM public.meter_dues WHERE ride_id = $1 AND from_user_id = $2 AND status NOT IN ('replaced', 'confirmed')
         ORDER BY created_at DESC LIMIT 1`,
        [ride, from],
      )
    )[0].id;
  const rideStatus = async (ride) => (await rows('SELECT status FROM public.rides WHERE id = $1', [ride]))[0].status;
  const shares = async (ride) =>
    Object.fromEntries(
      (
        await rows(
          `SELECT m.user_id, s.amount_paise::int AS p FROM public.meter_shares s JOIN public.ride_members m ON m.id = s.ride_member_id
           WHERE s.ride_id = $1`,
          [ride],
        )
      ).map((s) => [names[s.user_id], s.p]),
    );
  const notified = async (ride, user, type) =>
    (await rows('SELECT message FROM public.notifications WHERE entity_id = $1 AND user_id = $2 AND type = $3', [ride, user, type])).map((n) => n.message);

  it('everyone can open the ride at every step, from the moment it starts (changelog 026)', async () => {
    const ride = await startedRide([A, B]);
    const everyone = () => Promise.all([A, B, C].map((user) => view(user, ride)));
    for (const seen of await everyone()) {
      assert.deepEqual([seen.flow, seen.started, seen.can_correct, seen.can_undo], ['meter', false, false, false]);
    }
    await propose(C, ride, B);
    await everyone();
    await respond(B, ride, false);
    await stop(C, ride, 90, [A]);
    assert.equal((await everyone())[2].can_correct, true);
    await pay(A, 'report_meter_due', await dueId(ride, A), 'cash');
    await everyone();
    await pay(C, 'confirm_meter_due', await dueId(ride, A));
    await everyone();
    await handOver(C, ride, 150, B);
    await everyone();
    await finish(B, ride, 200);
    await everyone();
    await pay(B, 'confirm_meter_due', await dueId(ride, C));
    for (const seen of await everyone()) assert.equal(seen.ride_status, 'completed');

    // On their own, and with one total fare.
    const alone = await startedRide([]);
    await view(C, alone);
    await call(C, `SELECT public.set_fare_flow($1, 'total')`, [alone]);
    assert.equal((await view(C, alone)).flow, 'total');
  });

  it('splits each stretch between the people in the auto (spec example)', async () => {
    const ride = await startedRide([A, B]);
    await stop(C, ride, 90, [A]); // recorded for Asha, so she is told
    assert.deepEqual(await dues(ride), ['A>C 30 unpaid']);
    await stop(B, ride, 150, [B]); // recorded by Bina herself, so Chirag is told
    assert.deepEqual(await dues(ride), ['A>C 30 unpaid', 'B>C 60 unpaid']);
    assert.equal(await finish(C, ride, 200), 'awaiting_settlement');
    assert.deepEqual(await shares(ride), { A: 3000, B: 6000, C: 11000 });
    assert.deepEqual(await notified(ride, A, 'meter_due'), ['Pay Chirag ₹30 for your part of the ride.']);
    assert.deepEqual(await notified(ride, B, 'meter_due'), []);
    assert.equal((await notified(ride, C, 'meter_got_off')).length, 1);

    await pay(A, 'report_meter_due', await dueId(ride, A), 'cash');
    await pay(C, 'confirm_meter_due', await dueId(ride, A));
    assert.equal(await rideStatus(ride), 'awaiting_settlement');
    // Received without a report also counts; the last one completes the ride by itself.
    await pay(C, 'confirm_meter_due', await dueId(ride, B));
    assert.equal(await rideStatus(ride), 'completed');
    assert.equal((await notified(ride, A, 'ride_completed')).length, 1);
    assert.equal((await notified(ride, C, 'ride_completed')).length, 0, 'no notice about your own tap');
  });

  it('gives leftover paise in joining order, always adding up to the fare', async () => {
    const ride = await startedRide([A, B]);
    assert.equal(await finish(C, ride, 100), 'awaiting_settlement');
    assert.deepEqual(await shares(ride), { C: 3334, A: 3333, B: 3333 });
  });

  it('completes at once when the creator travelled alone', async () => {
    const ride = await startedRide([]);
    assert.equal(await finish(C, ride, 80), 'completed');
  });

  it('a collector who gets off passes on their share and the money they received (spec example)', async () => {
    const ride = await startedRide([A, B]);
    await stop(A, ride, 90, [A]);
    await pay(C, 'confirm_meter_due', await dueId(ride, A));
    await handOver(C, ride, 150, B); // only B is left, so no agreement is needed
    assert.deepEqual(await dues(ride), ['C>B 90 unpaid']);
    const mine = (await view(C, ride)).dues.find((d) => d.direction === 'you_owe');
    assert.deepEqual([mine.share_paise, mine.passed_on_paise], [6000, 3000]);
    assert.equal((await notified(ride, B, 'meter_collector')).length, 1);
    await finish(B, ride, 200);
    await pay(B, 'confirm_meter_due', await dueId(ride, C));
    assert.equal(await rideStatus(ride), 'completed');
    assert.deepEqual(await shares(ride), { A: 3000, B: 11000, C: 6000 });
  });

  it('unpaid money follows the role; a reported payment stays with the person who must answer', async () => {
    const ride = await startedRide([A, B, D]);
    await stop(A, ride, 80, [A]); // 20 each
    await stop(D, ride, 110, [D]); // +10 each
    await pay(D, 'report_meter_due', await dueId(ride, D), 'upi');
    await handOver(C, ride, 130, B); // +10 each
    assert.deepEqual(await dues(ride), ['A>B 20 unpaid', 'C>B 40 unpaid', 'D>C 30 payer_reported']);
    // Chirag did receive it: he now has to pass it on.
    await pay(C, 'confirm_meter_due', await dueId(ride, D));
    assert.deepEqual(await dues(ride), ['A>B 20 unpaid', 'C>B 30 unpaid', 'C>B 40 unpaid']);
    await finish(B, ride, 200);
    for (const from of [A, C, C]) await pay(B, 'confirm_meter_due', await dueId(ride, from));
    assert.equal(await rideStatus(ride), 'completed');
  });

  it('not received, or withdrawn, after the role moved: the amount moves too', async () => {
    for (const [by, action] of [[C, 'dispute_meter_due'], [D, 'withdraw_meter_report']]) {
      const ride = await startedRide([A, B, D]);
      await stop(D, ride, 40, [D]);
      await pay(D, 'report_meter_due', await dueId(ride, D), 'upi');
      await handOver(C, ride, 70, B, { also: [A] });
      assert.deepEqual(await dues(ride), ['A>B 20 unpaid', 'C>B 20 unpaid', 'D>C 10 payer_reported']);
      await pay(by, action, await dueId(ride, D));
      assert.deepEqual(await dues(ride), ['A>B 20 unpaid', 'C>B 20 unpaid', 'D>B 10 unpaid']);
    }
  });

  it('when more than one person is left, the next one has to agree', async () => {
    const ride = await startedRide([A, B, D]);
    await stop(D, ride, 40, [D]);
    await pay(C, 'confirm_meter_due', await dueId(ride, D));
    assert.equal(await sqlStateOf(handOver(C, ride, 60, B)), 'VRX07');
    assert.equal(await propose(C, ride, B), 'asked');
    assert.equal((await notified(ride, B, 'meter_asked')).length, 1);
    assert.equal(await respond(B, ride, false), 'declined');
    assert.equal(await sqlStateOf(respond(B, ride, true)), 'VRX07');
    await propose(C, ride, A);
    // Chirag holds Dev's money, so the role waits until he gets off.
    assert.equal(await respond(A, ride, true), 'agreed');
    assert.equal(await sqlStateOf(handOver(C, ride, 60, B)), 'VRX07');
    await handOver(C, ride, 60, A);
    assert.equal((await view(A, ride)).people.find((p) => p.is_collector).name, 'Asha');
  });

  it('the role moves at once while nobody’s money is held, with its unpaid amounts', async () => {
    const ride = await startedRide([A, B, D]);
    await stop(D, ride, 40, [D]);
    await propose(C, ride, A);
    assert.equal(await respond(A, ride, true), 'moved');
    assert.deepEqual(await dues(ride), ['D>A 10 unpaid']);
    assert.equal(await propose(A, ride, B, true), 'moved', 'agreed in person');
    assert.deepEqual(await dues(ride), ['D>B 10 unpaid']);
    assert.equal(await sqlStateOf(propose(C, ride, A)), 'VRX02', 'no longer paying the driver');
    await stop(C, ride, 70, [C]); // the creator can now just get off
    assert.deepEqual(await dues(ride), ['C>B 20 unpaid', 'D>B 10 unpaid']);
  });

  it('someone in the auto can take over from a collector who left', async () => {
    const ride = await startedRide([A, B]);
    const take = async (by) =>
      scalar(by, 'SELECT public.take_over_collector($1, $2, $3, $4)', [ride, randomUUID(), await version(ride), 6000]);
    assert.equal(await sqlStateOf(take(C)), 'VRX07');
    assert.equal(await take(A), 'recorded');
    assert.deepEqual(await dues(ride), ['C>A 20 unpaid']);
    await stop(B, ride, 80, [B]);
    assert.equal(await finish(A, ride, 100), 'awaiting_settlement');
  });

  it('people who get in later pay only from there, and never boarding costs nothing', async () => {
    const ride = await startedRide([A, B]);
    const setIn = async (who, inAuto) =>
      call(C, 'SELECT public.set_in_auto($1, $2, $3, $4)', [ride, await version(ride), await member(ride, who), inAuto]);
    await setIn(A, false);
    await setIn(B, false);
    assert.equal(await sqlStateOf(stop(A, ride, 10, [A])), 'VRX05');
    await stop(C, ride, 30, [], { on: [A] });
    await stop(A, ride, 70, [A]);
    assert.deepEqual(await dues(ride), ['A>C 20 unpaid']);
    await finish(C, ride, 100);
    assert.deepEqual(await shares(ride), { C: 8000, A: 2000 });
    assert.equal(await sqlStateOf(setIn(B, true)), 'VRX01');
  });

  it('corrects the latest stop until money from it is received, and can undo it', async () => {
    const ride = await startedRide([A, B]);
    await stop(A, ride, 90, [A]);
    await pay(A, 'report_meter_due', await dueId(ride, A), 'upi');
    await correct(C, ride, 60);
    assert.deepEqual(await dues(ride), ['A>C 20 unpaid']);
    assert.equal(await sqlStateOf(correct(A, ride, 90)), 'VRX02');
    await correct(C, ride, null);
    assert.deepEqual(await dues(ride), []);
    assert.equal((await notified(ride, A, 'meter_corrected')).length, 1);
    await stop(A, ride, 90, [A]);
    await pay(C, 'confirm_meter_due', await dueId(ride, A));
    assert.equal(await sqlStateOf(correct(C, ride, 60)), 'VRX06');
    await handOver(C, ride, 150, B);
    assert.equal(await sqlStateOf(correct(B, ride, null)), 'VRX06', 'a change of collector can’t be undone');
    await correct(B, ride, 120); // keeps the money Chirag passes on
    assert.deepEqual(await dues(ride), ['C>B 75 unpaid']);
    assert.equal(await sqlStateOf(correct(B, ride, 80)), 'VRX04', 'never below the stop before');
  });

  it('retries change nothing, and an out-of-date screen is refused', async () => {
    const ride = await startedRide([A, B]);
    const key = randomUUID();
    const seen = await version(ride);
    await stop(A, ride, 90, [A], { key, at: seen });
    await stop(A, ride, 90, [A], { key, at: seen });
    assert.deepEqual(await dues(ride), ['A>C 30 unpaid']);
    assert.equal(await sqlStateOf(stop(B, ride, 90, [B], { at: seen })), 'VRX03');
    assert.equal(await sqlStateOf(stop(B, ride, 89, [B])), 'VRX04');
    const end = randomUUID();
    await finish(C, ride, 120, end);
    assert.equal(await finish(C, ride, 120, end), 'awaiting_settlement');
    assert.equal(await sqlStateOf(finish(C, ride, 130)), 'VRX01', 'the final amount is final');
  });

  it('riders record only themselves, and the collector can’t just walk away', async () => {
    const ride = await startedRide([A, B]);
    assert.equal(await sqlStateOf(stop(A, ride, 90, [B])), 'VRX02');
    assert.equal(await sqlStateOf(stop(A, ride, 90, [A, B])), 'VRX02');
    assert.equal(await sqlStateOf(stop(C, ride, 90, [C])), 'VRX07');
    assert.equal(await sqlStateOf(finish(A, ride, 90)), 'VRX02');
    await stop(C, ride, 90, [A, B], { estimated: true });
    assert.equal(await sqlStateOf(stop(A, ride, 95, [A])), 'VRX05', 'no getting off twice');
    assert.equal((await view(A, ride)).stops[0].estimated, true);
  });

  it('only the people in a payment can see or change it, and UPI IDs stay private', async () => {
    const ride = await startedRide([A, B]);
    await stop(A, ride, 90, [A]);
    const due = await dueId(ride, A);
    for (const user of [B, EVE]) {
      assert.equal(await sqlStateOf(pay(user, 'report_meter_due', due, 'upi')), 'VRR10');
      assert.equal(await sqlStateOf(pay(user, 'confirm_meter_due', due)), 'VRR10');
      assert.equal(await sqlStateOf(call(user, 'SELECT * FROM public.start_meter_upi_payment($1)', [due])), 'VRR10');
    }
    assert.equal(await sqlStateOf(pay(A, 'confirm_meter_due', due)), 'VRR10', 'the payer can’t confirm');
    assert.equal(await sqlStateOf(pay(C, 'dispute_meter_due', due)), 'VRX08', 'nothing reported yet');
    assert.equal(await sqlStateOf(view(EVE, ride)), 'VRR10');
    assert.equal(await sqlStateOf(call(null, 'SELECT public.get_meter_ride($1)', [ride])), '42501');
    assert.equal(await sqlStateOf(call(A, 'SELECT * FROM public.meter_dues')), '42501');

    const seenByB = await view(B, ride);
    assert.deepEqual(seenByB.dues, []);
    assert.equal(seenByB.people.find((p) => p.name === 'Asha').share_paise, null);
    const upi = (await rows('SELECT upi_id FROM public.user_private_details WHERE user_id = $1', [C]))[0].upi_id;
    assert.ok(!JSON.stringify(await view(A, ride)).includes(upi));
    const handoff = (await call(A, 'SELECT * FROM public.start_meter_upi_payment($1)', [due])).rows[0];
    assert.deepEqual([handoff.payee_upi_id, handoff.amount], [upi, '30.00']);
    const qr = (await call(C, 'SELECT * FROM public.get_meter_qr($1)', [ride])).rows;
    assert.deepEqual(qr.map((q) => [q.rider_name, q.payee_upi_id, q.amount]), [['Asha', upi, '30.00']]);
    assert.deepEqual((await call(A, 'SELECT * FROM public.get_meter_qr($1)', [ride])).rows, []);
    assert.equal(await sqlStateOf(call(EVE, 'SELECT * FROM public.get_meter_qr($1)', [ride])), 'VRR10');

    await clearContactDetails(db, C, { upi: true });
    assert.equal(await sqlStateOf(call(A, 'SELECT * FROM public.start_meter_upi_payment($1)', [due])), 'VRP03');
    assert.equal((await view(A, ride)).dues[0].upi_available, false);
    await db.query('UPDATE public.user_private_details SET upi_id = $2 WHERE user_id = $1', [C, upi]);
  });

  it('Uber means one total fare, switchable by the creator until someone gets off', async () => {
    const ride = await newRide([A]);
    await call(C, 'SELECT public.note_uber_opened($1)', [ride]);
    assert.equal(await sqlStateOf(call(A, 'SELECT public.note_uber_opened($1)', [ride])), 'VRR10');
    await call(C, 'SELECT public.start_ride_with_meter($1)', [ride]);
    assert.deepEqual(await view(C, ride), { flow: 'total', ride_status: 'in_progress', can_switch: true });
    assert.equal(await sqlStateOf(stop(A, ride, 50, [A])), 'VRX01');
    const setFlow = (by, flow) => scalar(by, 'SELECT public.set_fare_flow($1, $2)', [ride, flow]);
    assert.equal(await sqlStateOf(setFlow(A, 'meter')), 'VRR10');
    await setFlow(C, 'meter');
    await propose(C, ride, A, true);
    await setFlow(C, 'total');
    await setFlow(C, 'meter');
    assert.equal((await view(C, ride)).people.find((p) => p.is_collector).name, 'Chirag', 'switching starts again');
    await stop(A, ride, 50, [A]);
    assert.equal(await sqlStateOf(setFlow(C, 'total')), 'VRX09');
  });

  it('keeps released app versions working', async () => {
    // Started by an old version: always one total fare.
    const old = await newRide([A]);
    await call(C, 'SELECT public.start_ride($1)', [old]);
    assert.equal((await view(C, old)).flow, 'total');
    assert.equal((await view(C, old)).can_switch, false);
    assert.equal(await scalar(C, 'SELECT public.finalize_ride_fare($1, $2)', [old, 10000]), 'finalized');

    // Started by the new version, nobody off yet: a total fare from an old version still works.
    const mixed = await startedRide([A]);
    assert.equal(await scalar(C, 'SELECT public.finalize_ride_fare($1, $2)', [mixed, 10000]), 'finalized');
    assert.equal((await view(C, mixed)).flow, 'total');

    // Someone got off: old versions can't enter a fare or end the ride over open amounts.
    const ride = await startedRide([A]);
    await stop(A, ride, 50, [A]);
    assert.equal(await sqlStateOf(call(C, 'SELECT public.finalize_ride_fare($1, $2)', [ride, 10000])), 'VRF02');
    await finish(C, ride, 100);
    assert.equal(await sqlStateOf(call(C, 'SELECT public.complete_ride($1)', [ride])), 'VRP06');
    assert.deepEqual((await call(C, 'SELECT * FROM public.get_ride_fare($1)', [ride])).rows, []);
    for (const user of [A, C]) {
      const history = (await call(user, 'SELECT * FROM public.list_my_payment_history(50)')).rows;
      assert.ok(!history.some((h) => h.ride_id === ride));
      const all = (await call(user, 'SELECT * FROM public.list_my_ride_payments(50)')).rows.filter((h) => h.ride_id === ride);
      assert.deepEqual(all.map((h) => [h.source, h.direction, Number(h.amount_paise)]), [['meter', user === A ? 'you_owe' : 'owed_to_you', 2500]]);
    }
  });

  it('pages through both kinds of payment without gaps or repeats', async () => {
    const all = (await call(C, 'SELECT * FROM public.list_my_ride_payments(50)')).rows.map((r) => r.fare_share_id);
    assert.ok(all.length > 6 && all.length < 50);
    const paged = [];
    for (let last = null; ; ) {
      const page = (await call(C, 'SELECT *, departure_time::text AS raw FROM public.list_my_ride_payments(3, $1, $2)', [last?.raw ?? null, last?.fare_share_id ?? null])).rows;
      paged.push(...page.map((r) => r.fare_share_id));
      if (page.length < 3) break;
      last = page.at(-1);
    }
    assert.deepEqual(paged, all);
  });

  it('keeps history: nothing is deleted, amounts never change, statuses follow the rules', async () => {
    const ride = await startedRide([A]);
    await stop(A, ride, 50, [A]);
    const due = await dueId(ride, A);
    await pay(C, 'confirm_meter_due', due);
    assert.equal(await sqlStateOf(pay(C, 'dispute_meter_due', due)), 'VRX08');
    assert.equal(await sqlStateOf(db.query(`UPDATE public.meter_dues SET status = 'unpaid', confirmed_at = NULL WHERE id = $1`, [due])), 'VRX08');
    assert.equal(await sqlStateOf(db.query('UPDATE public.meter_dues SET share_paise = 1 WHERE id = $1', [due])), 'VRX10');
    assert.equal(await sqlStateOf(db.query('UPDATE public.meter_stops SET amount_paise = 1 WHERE ride_id = $1', [ride])), 'VRX10');
    for (const table of ['meter_dues', 'meter_stops', 'meter_stop_people', 'meter_events']) {
      assert.equal(await sqlStateOf(db.query(`DELETE FROM public.${table}`)), 'VRX10', table);
    }
    const log = await rows('SELECT type, actor_id FROM public.meter_events WHERE ride_id = $1 ORDER BY id', [ride]);
    assert.deepEqual(log.map((e) => e.type), ['stop', 'due', 'due']);
    assert.deepEqual(log.map((e) => e.actor_id), [A, A, C]);
  });

  it('open amounts block deleting an account, on both sides', async () => {
    const ride = await startedRide([A, B]);
    await stop(A, ride, 90, [A]);
    await handOver(C, ride, 120, B);
    await finish(B, ride, 150);
    const blockers = async (user) => (await rows('SELECT public.account_deletion_blockers($1) AS b', [user]))[0].b;
    assert.ok((await blockers(A)).includes('payment_payer'));
    assert.ok((await blockers(B)).includes('payment_receiver'));
    assert.deepEqual(await blockers(EVE), []);
  });

  it('any order of events: shares add up, and everyone ends up paying exactly their share', async () => {
    let seed = 7;
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 25; round += 1) {
      const riders = [A, B, D].slice(0, 1 + random(3));
      const ride = await startedRide(riders);
      let inside = [C, ...riders];
      let collector = C;
      let meter = 0;
      while (inside.length > 1 && random(4) > 0) {
        meter += 10 + random(90);
        const next = inside.filter((u) => u !== collector)[random(inside.length - 1)];
        if (random(3) === 0) {
          await handOver(collector, ride, meter, next, { agreed: true });
          inside = inside.filter((u) => u !== collector);
          collector = next;
        } else {
          await stop(random(2) ? next : collector, ride, meter, [next]);
          inside = inside.filter((u) => u !== next);
        }
        for (const due of await rows(`SELECT id, from_user_id AS f, to_user_id AS t, status FROM public.meter_dues WHERE ride_id = $1 AND status IN ('unpaid', 'payer_reported', 'disputed')`, [ride])) {
          const choice = random(5);
          if (choice === 0) await pay(due.t, 'confirm_meter_due', due.id);
          else if (choice === 1) await pay(due.f, 'report_meter_due', due.id, 'upi');
          else if (choice === 2 && due.status === 'payer_reported') await pay(due.t, 'dispute_meter_due', due.id);
        }
      }
      meter += 1 + random(90);
      await finish(collector, ride, meter);
      for (let open; (open = await rows(`SELECT id, to_user_id AS t FROM public.meter_dues WHERE ride_id = $1 AND status IN ('unpaid', 'payer_reported', 'disputed') LIMIT 1`, [ride])).length; ) {
        await pay(open[0].t, 'confirm_meter_due', open[0].id);
      }
      assert.equal(await rideStatus(ride), 'completed');
      const share = await shares(ride);
      assert.equal(Object.values(share).reduce((a, b) => a + b, 0), meter * 100);
      const net = { [names[collector]]: meter * 100 };
      for (const d of await rows(`SELECT from_user_id AS f, to_user_id AS t, (share_paise + passed_on_paise)::int AS p FROM public.meter_dues WHERE ride_id = $1 AND status = 'confirmed'`, [ride])) {
        net[names[d.f]] = (net[names[d.f]] ?? 0) + d.p;
        net[names[d.t]] = (net[names[d.t]] ?? 0) - d.p;
      }
      assert.deepEqual(net, share, `round ${round}`);
    }
  });
});

describe('changelog 025 round trip', () => {
  it('applies, rolls back to exactly the functions before it, and re-applies', async () => {
    const db = await createDatabase();
    const state = async () =>
      (
        await db.query(`SELECT p.oid::regprocedure::text AS name, p.prosrc, p.proacl::text AS acl FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace UNION ALL
          SELECT 'table ' || relname, '', relacl::text FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' UNION ALL
          SELECT 'trigger ' || tgname, '', '' FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`)
      ).rows;
    await applyChangesets(db, changesets.slice(0, first));
    const before025 = await state();
    await applyChangesets(db, own);
    const applied = await state();
    await rollbackChangesets(db, own);
    assert.deepEqual(await state(), before025);
    await applyChangesets(db, own);
    assert.deepEqual(await state(), applied);
    await db.close();
  });
});
