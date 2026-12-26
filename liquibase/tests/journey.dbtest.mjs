// Task 12: the whole MVP journey through the client functions only, in one database, the
// way the app calls them: sign-in and onboarding, admin bootstrap and a restricted
// community, discovery, ride creation, join requests, start, fare, UPI and cash payment
// reports, creator confirmation and dispute, completion, history and notifications, with
// privacy and money checks along the way. Users are created in auth.users as Supabase Auth
// would after Google sign-in; the operator inserts the first admin role, as the release
// runbook documents. Everything else goes through asCaller(). Run with `npm run test:db`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { applyChangesets, asCaller, createDatabase, loadChangesets, sqlStateOf, TEST_PINS } from './harness.mjs';

const ids = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  cara: '00000000-0000-4000-8000-0000000000c1', // ride creator
  alice: '00000000-0000-4000-8000-0000000000c2',
  bob: '00000000-0000-4000-8000-0000000000c3', // declined, later suspended
  dev: '00000000-0000-4000-8000-0000000000c4',
  eve: '00000000-0000-4000-8000-0000000000c5', // signed in, never joins the community
};
const PRIVATE = /\+9198|oksbi|okicici|okaxis/;
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('end-to-end MVP journey through the client functions', () => {
  let db;
  let community;
  let ride;
  const call = (userId, sql, params) => asCaller(db, userId, (tx) => tx.query(sql, params));
  const one = async (userId, sql, params) => (await call(userId, sql, params)).rows[0];
  const scalar = async (userId, sql, params) => Object.values(await one(userId, sql, params))[0];
  const settlement = (userId) => scalar(userId, 'SELECT public.get_settlement($1)', [ride]);

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, loadChangesets());
    // Supabase Auth creates these rows after Google sign-in.
    await db.exec(`INSERT INTO auth.users (id) VALUES ${Object.values(ids)
      .map((id) => `('${id}')`)
      .join(', ')}`);
  });
  after(() => db.close());

  it('1. onboards every user with a profile, a private phone number and a UPI ID (both required since VROAM-25)', async () => {
    const people = [
      [ids.admin, 'Asha Admin', '+919800000001', 'asha.admin@okhdfcbank'],
      [ids.cara, 'Cara Shah', '+919800000002', 'cara.shah@oksbi'],
      [ids.alice, 'Alice Iyer', '+919800000003', 'alice@okicici'],
      [ids.bob, 'Bob Mehta', '+919800000004', 'bob.mehta@ybl'],
      [ids.dev, 'Dev Rao', '+919800000005', 'dev.rao@okaxis'],
      [ids.eve, 'Eve Nair', '+919800000006', 'eve.nair@paytm'],
    ];
    for (const [index, [id, name, phone, upi]] of people.entries()) {
      if (index % 2 === 0) {
        // The current app: one setup screen saves everything together.
        await call(id, 'SELECT public.save_my_setup_details($1, NULL, $2, $3)', [name, phone, upi]);
      } else {
        // Older app versions: profile first, then the UPI step. Setup can't finish in between.
        await call(id, 'SELECT public.upsert_my_profile($1, NULL, $2)', [name, phone]);
        assert.equal(await sqlStateOf(call(id, 'SELECT public.complete_my_onboarding()')), 'P0002');
        await call(id, 'SELECT public.set_my_upi_id($1)', [upi]);
      }
      assert.ok(await scalar(id, 'SELECT public.complete_my_onboarding()'));
    }
    assert.equal(
      await sqlStateOf(call(ids.bob, 'SELECT public.set_my_upi_id($1)', ['not a upi id'])),
      '23514',
      'the backend refuses a malformed UPI ID',
    );
    const verified = await db.query(
      'SELECT count(*)::int AS n FROM public.user_private_details WHERE upi_verified_at IS NOT NULL OR phone_verified_at IS NOT NULL',
    );
    assert.equal(verified.rows[0].n, 0, 'a format check never marks anything verified');
    // A user reads only their own private details.
    const mine = await call(ids.alice, 'SELECT user_id, upi_id FROM public.user_private_details');
    assert.deepEqual(mine.rows, [{ user_id: ids.alice, upi_id: 'alice@okicici' }]);
  });

  it('2. bootstraps the first admin by operator SQL, who creates a restricted community', async () => {
    assert.equal(
      await sqlStateOf(call(ids.cara, 'SELECT public.admin_list_users(NULL, NULL, 20, NULL, NULL)')),
      'VRA01',
      'nobody is staff until the operator grants a role',
    );
    await db.exec(`
      INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin');
      INSERT INTO public.admin_actions (admin_user_id, action_type, target_type, target_id, reason)
      VALUES ('${ids.admin}', 'role_granted', 'user', '${ids.admin}', 'First admin');
    `);
    community = await scalar(ids.admin, 'SELECT public.admin_create_community($1, $2, $3, $4, $5, $6)', [
      randomUUID(),
      'NMIMS Mumbai',
      'college',
      'Students and staff',
      'restricted',
      'Launch community',
    ]);
    assert.ok(community);
  });

  it('3. members request to join, the admin approves them, and each is notified', async () => {
    for (const id of [ids.cara, ids.alice, ids.bob, ids.dev]) {
      assert.equal(await scalar(id, 'SELECT public.join_community($1)', [community]), 'pending');
    }
    // Pending membership grants no ride visibility.
    assert.equal(
      await sqlStateOf(call(ids.cara, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, 4, $5, $6, NULL, NULL, $7, $8, $9, $10, $11)', [
        randomUUID(),
        'Borivali West',
        'NMIMS',
        hoursFromNow(3),
        'cab',
        'equal',
        [community],
        ...TEST_PINS,
      ])),
      'VRR04',
    );
    const requests = (
      await call(ids.admin, 'SELECT membership_id, user_id FROM public.admin_list_membership_requests(50, NULL, NULL)')
    ).rows;
    assert.equal(requests.length, 4);
    for (const r of requests) {
      assert.equal(
        await scalar(ids.admin, 'SELECT public.admin_decide_membership($1, true, $2)', [r.membership_id, 'Verified student']),
        'active',
      );
    }
    for (const id of [ids.cara, ids.alice, ids.bob, ids.dev]) {
      const n = await one(id, `SELECT type FROM public.list_my_notifications(20, NULL, NULL) WHERE type = 'membership_approved'`);
      assert.ok(n, id);
    }
  });

  it('4. the creator posts a ride the community can discover, and outsiders cannot', async () => {
    const clientRequestId = randomUUID();
    const args = [clientRequestId, 'Borivali West', 'NMIMS', hoursFromNow(3), 'cab', 'equal', [community], ...TEST_PINS];
    const sql = `SELECT public.create_ride_with_locations($1, $2, $3, $4, 4, $5, $6, 'Outside Gate 1', NULL, $7, $8, $9, $10, $11)`;
    ride = await scalar(ids.cara, sql, args);
    assert.equal(await scalar(ids.cara, sql, args), ride, 'a retried post returns the same ride');

    const feed = (await call(ids.alice, 'SELECT * FROM public.list_community_rides($1)', [community])).rows;
    assert.deepEqual(
      feed.map((r) => r.id),
      [ride],
    );
    assert.doesNotMatch(JSON.stringify(feed), PRIVATE);
    assert.notEqual(
      await sqlStateOf(call(ids.eve, 'SELECT * FROM public.get_ride($1)', [ride])),
      null,
      'a user outside the audience cannot open the ride',
    );
  });

  it('5. riders request seats; the creator accepts two and declines one', async () => {
    const request = async (id) =>
      one(id, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [randomUUID(), ride, 'Kandivali', 'NMIMS', ...TEST_PINS]);
    const alice = await request(ids.alice);
    const bob = await request(ids.bob);
    const dev = await request(ids.dev);
    assert.equal(alice.status, 'pending');
    assert.equal(
      await sqlStateOf(request(ids.cara)),
      'VRQ02',
      'the creator cannot request their own ride',
    );
    const visible = (await call(ids.alice, 'SELECT * FROM public.list_ride_requests($1)', [ride]).catch(() => ({ rows: [] })))
      .rows;
    assert.equal(visible.length, 0, "a rider never sees other applicants' requests");

    const respond = (id, accept) => scalar(ids.cara, 'SELECT public.respond_to_join_request($1, $2)', [id, accept]);
    assert.equal(await respond(alice.request_id, true), 'accepted');
    assert.equal(await respond(alice.request_id, true), 'accepted', 'a retried accept changes nothing');
    assert.equal(await respond(bob.request_id, false), 'rejected');
    assert.equal(await respond(dev.request_id, true), 'accepted');

    const members = (await call(ids.cara, 'SELECT * FROM public.list_ride_members($1)', [ride])).rows;
    assert.equal(members.length, 3);
    assert.doesNotMatch(JSON.stringify(members), PRIVATE, 'the lobby never shows phone numbers or UPI IDs');
    assert.equal(
      await sqlStateOf(call(ids.alice, 'SELECT * FROM public.list_ride_members($1)', [ride])),
      'VRR10',
      'only the creator opens the lobby',
    );
    assert.equal((await one(ids.alice, 'SELECT filled_seats FROM public.get_ride($1)', [ride])).filled_seats, 3);
  });

  it('6. the creator starts the ride and enters a fare that splits exactly', async () => {
    assert.equal(await scalar(ids.cara, 'SELECT public.start_ride($1)', [ride]), 'in_progress');
    assert.notEqual(
      await sqlStateOf(call(ids.alice, 'SELECT public.finalize_ride_fare($1, 68401)', [ride])),
      null,
      'only the creator enters the fare',
    );
    assert.equal(await scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, 68401)', [ride]), 'finalized');
    assert.equal(
      await scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, 68401)', [ride]),
      'already_finalized',
      'a retried fare entry writes nothing',
    );
    const shares = (await call(ids.alice, 'SELECT * FROM public.get_ride_fare($1)', [ride])).rows;
    assert.equal(shares.length, 3);
    assert.equal(
      shares.reduce((sum, s) => sum + BigInt(s.amount_paise), 0n),
      68401n,
      'shares add up to the fare to the paisa',
    );
    const amounts = shares.map((s) => Number(s.amount_paise)).sort((a, b) => a - b);
    assert.ok(amounts[2] - amounts[0] <= 1, 'an equal split differs by at most one paisa');
  });

  it('7. Alice pays by UPI and Dev by cash; nothing counts until the creator confirms', async () => {
    const owed = Number((await settlement(ids.cara)).owed_paise);
    const aliceDue = await one(ids.alice, 'SELECT * FROM public.get_my_payment($1)', [ride]);
    const devDue = await one(ids.dev, 'SELECT * FROM public.get_my_payment($1)', [ride]);
    assert.equal(Number(aliceDue.amount_paise) + Number(devDue.amount_paise), owed, "the creator's own share is not owed");

    const handoff = await one(ids.alice, 'SELECT * FROM public.start_upi_payment($1)', [ride]);
    assert.equal(handoff.payee_upi_id, 'cara.shah@oksbi', 'only the payer sees the payee UPI ID, to pay');
    assert.equal(await scalar(ids.alice, 'SELECT public.report_payment($1, $2)', [ride, 'upi']), 'payer_reported');
    assert.equal(await scalar(ids.dev, 'SELECT public.report_payment($1, $2)', [ride, 'cash']), 'payer_reported');
    // The payment row exists once the rider starts paying; read its id again.
    aliceDue.payment_id = (await one(ids.alice, 'SELECT payment_id FROM public.get_my_payment($1)', [ride])).payment_id;
    devDue.payment_id = (await one(ids.dev, 'SELECT payment_id FROM public.get_my_payment($1)', [ride])).payment_id;

    let s = await settlement(ids.cara);
    assert.equal(Number(s.collected_paise), 0, 'a payer report is not a confirmation');
    assert.equal(Number(s.reported_paise), owed);
    assert.doesNotMatch(JSON.stringify(s), PRIVATE);
    assert.notEqual(
      await sqlStateOf(call(ids.alice, 'SELECT public.confirm_payment($1)', [aliceDue.payment_id])),
      null,
      'a rider cannot confirm their own payment',
    );
    assert.equal(await sqlStateOf(call(ids.cara, 'SELECT public.complete_ride($1)', [ride])), 'VRP06');

    assert.equal(await scalar(ids.cara, 'SELECT public.confirm_payment($1)', [aliceDue.payment_id]), 'confirmed');
    assert.equal(await scalar(ids.cara, 'SELECT public.dispute_payment($1)', [devDue.payment_id]), 'disputed');
    s = await settlement(ids.cara);
    assert.equal(Number(s.collected_paise), Number(aliceDue.amount_paise));
    assert.equal(Number(s.disputed_paise), Number(devDue.amount_paise));
    assert.equal(Number(s.remaining_paise), Number(devDue.amount_paise));
    assert.equal(
      Number(s.collected_paise) + Number(s.remaining_paise),
      owed,
      'collected and remaining reconcile with the amount owed',
    );
    assert.equal(await sqlStateOf(call(ids.cara, 'SELECT public.complete_ride($1)', [ride])), 'VRP06', 'disputed blocks completion');
  });

  it('8. the creator settles the dispute and completes the ride', async () => {
    const devDue = await one(ids.dev, 'SELECT * FROM public.get_my_payment($1)', [ride]);
    assert.equal(await scalar(ids.cara, 'SELECT public.confirm_payment($1)', [devDue.payment_id]), 'confirmed');
    const s = await settlement(ids.cara);
    assert.equal(Number(s.collected_paise), Number(s.owed_paise));
    assert.equal(s.can_complete, true);
    assert.equal(await scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]), 'completed');
    assert.equal(await scalar(ids.cara, 'SELECT public.complete_ride($1)', [ride]), 'completed');
  });

  it('9. history and notifications match the ride and money for each person', async () => {
    const past = (await call(ids.alice, `SELECT * FROM public.list_my_rides('past')`)).rows;
    assert.equal(past.length, 1);
    assert.equal(past[0].ride_status, 'completed');
    assert.equal(past[0].payment_status, 'confirmed');
    const aliceShare = await one(ids.alice, 'SELECT amount_paise FROM public.get_my_payment($1)', [ride]);
    assert.equal(Number(past[0].my_share_paise), Number(aliceShare.amount_paise));

    const creatorPast = (await call(ids.cara, `SELECT * FROM public.list_my_rides('past')`)).rows[0];
    assert.equal(Number(creatorPast.collected_paise), Number(creatorPast.owed_paise));

    const history = (await call(ids.alice, 'SELECT * FROM public.list_my_payment_history()')).rows;
    assert.equal(history.length, 1);
    assert.equal(history[0].status, 'confirmed');
    const creatorHistory = (await call(ids.cara, 'SELECT * FROM public.list_my_payment_history()')).rows;
    assert.equal(creatorHistory.length, 2);

    for (const id of [ids.cara, ids.alice, ids.dev]) {
      assert.equal(await scalar(id, 'SELECT public.count_my_completed_rides()'), 1, id);
    }
    assert.equal(await scalar(ids.bob, 'SELECT public.count_my_completed_rides()'), 0);
    const aliceTypes = (await call(ids.alice, 'SELECT type FROM public.list_my_notifications(50, NULL, NULL)')).rows.map(
      (r) => r.type,
    );
    for (const type of ['membership_approved', 'join_request_accepted', 'ride_started', 'payment_due', 'payment_confirmed', 'ride_completed']) {
      assert.ok(aliceTypes.includes(type), type);
    }
    const all = (await call(ids.alice, 'SELECT * FROM public.list_my_notifications(50, NULL, NULL)')).rows;
    assert.doesNotMatch(JSON.stringify(all), PRIVATE);
  });

  it('10. a suspended account keeps its history but cannot start anything new; nothing was deleted', async () => {
    assert.equal(
      await scalar(ids.admin, 'SELECT public.admin_set_user_status($1, $2, $3)', [ids.bob, 'suspended', 'Repeated no-shows']),
      'suspended',
    );
    assert.equal(
      await sqlStateOf(call(ids.bob, `SELECT public.create_ride_with_locations($1, 'Andheri', 'NMIMS', $2, 2, 'auto', 'equal', NULL, NULL, $3, $4, $5, $6, $7)`, [
        randomUUID(),
        hoursFromNow(4),
        [community],
        ...TEST_PINS,
      ])),
      'VRU01',
    );
    const counts = (
      await db.query(`SELECT
        (SELECT count(*)::int FROM public.ride_requests WHERE ride_id = $1) AS requests,
        (SELECT count(*)::int FROM public.ride_members WHERE ride_id = $1) AS members,
        (SELECT count(*)::int FROM public.payment_events) AS payment_events,
        (SELECT count(*)::int FROM public.admin_actions) AS audit`, [ride])
    ).rows[0];
    assert.deepEqual(counts, { requests: 3, members: 3, payment_events: counts.payment_events, audit: counts.audit });
    assert.ok(counts.payment_events >= 6, 'every payment step is kept');
    // role grant + community + 4 approvals + suspension
    assert.equal(counts.audit, 7);
  });
});
