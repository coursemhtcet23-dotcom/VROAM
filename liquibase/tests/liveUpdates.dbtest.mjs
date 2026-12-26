// Live-update signals (changelog 023, VROAM-25 part 4): who gets the ride, feed and
// notification signals on their own channel, that they carry ids only, the viewing heartbeat
// and its access checks, once-per-transaction sending, account deletion, and the
// apply/rollback/re-apply round trip. All names and places are made up.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { rollbackChangesets, applyChangesets, sqlStateOf } from './harness.mjs';
import { changesets, freshDatabase, helpers, ids } from './rideChatFixtures.mjs';

const vroam25live = changesets.filter((cs) => cs.file.endsWith('023-live-updates.sql'));
const LIVE_EVENTS = ['ride', 'feed', 'notification'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('live-update signals (changelog 023)', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  after(() => db.close());

  const lastId = async () => Number((await h.owner('SELECT COALESCE(max(id), 0) AS id FROM realtime.messages'))[0].id);
  /** Live signals after `since` as "event:userId" strings, plus the raw rows. */
  const liveSince = async (since) => {
    const rows = await h.owner(
      'SELECT topic, event, payload, private FROM realtime.messages WHERE id > $1 AND event = ANY($2) ORDER BY id',
      [since, LIVE_EVENTS],
    );
    return { rows, list: rows.map((r) => `${r.event}:${r.topic.replace('ride-chat-user:', '')}`) };
  };
  const rideSignals = (signals) => signals.list.filter((s) => s.startsWith('ride:')).sort();
  const viewing = (userId, kind, target, on = true) =>
    h.call(userId, 'SELECT public.set_live_viewing($1, $2, $3)', [kind, target, on]);

  it('applies, rolls back 023 and re-applies', async () => {
    assert.deepEqual(
      vroam25live.map((cs) => cs.id),
      ['vroam:079-live-viewing', 'vroam:080-live-signal-functions', 'vroam:081-live-signal-triggers', 'vroam:082-live-account-deletion'],
    );
    const other = await freshDatabase();
    const state = async () =>
      (
        await other.query(
          `SELECT to_regclass('public.live_viewing') IS NOT NULL AS live_table,
                  (SELECT count(*)::int FROM pg_proc WHERE proname IN ('set_live_viewing', 'live_ride_changed', 'live_signal',
                     'live_can_see_ride', 'live_first_in_transaction', 'live_signal_ride_change', 'live_signal_notification',
                     'clear_deleted_account_live_viewing')) AS functions,
                  (SELECT count(*)::int FROM pg_trigger WHERE tgname LIKE '%\\_live\\_signal'
                     OR tgname = 'account_deletions_clear_live_viewing') AS triggers`,
        )
      ).rows[0];
    try {
      assert.deepEqual(await state(), { live_table: true, functions: 8, triggers: 8 });
      await rollbackChangesets(other, vroam25live);
      assert.deepEqual(await state(), { live_table: false, functions: 0, triggers: 0 });
      await applyChangesets(other, vroam25live);
      assert.deepEqual(await state(), { live_table: true, functions: 8, triggers: 8 });
    } finally {
      await other.close();
    }
  });

  it('signals a ride change to its creator, riders, pending requesters and viewers who can see it', async () => {
    const ride = await h.createRide();
    await h.join(ids.alice, ride);
    await h.request(ids.bob, ride);
    await viewing(ids.dave, 'ride', ride); // community member with the ride open
    // An outsider can't register as a viewer, and a forged row is ignored when sending.
    assert.equal(await sqlStateOf(viewing(ids.olga, 'ride', ride)), 'VRR10');
    await h.owner(`INSERT INTO public.live_viewing (user_id, kind, target_id) VALUES ($1, 'ride', $2)`, [ids.olga, ride]);

    const since = await lastId();
    const amyRequest = await h.request(ids.amy, ride);
    assert.deepEqual(rideSignals(await liveSince(since)), [
      `ride:${ids.alice}`,
      `ride:${ids.amy}`,
      `ride:${ids.bob}`,
      `ride:${ids.cara}`,
      `ride:${ids.dave}`,
    ].sort());

    const accepted = await lastId();
    await h.respond(amyRequest, true);
    const signals = await liveSince(accepted);
    assert.ok(!signals.list.includes(`ride:${ids.olga}`));
    assert.ok(!signals.list.includes(`ride:${ids.rita}`));
    for (const row of signals.rows) {
      assert.equal(row.private, true);
      assert.ok(row.topic.startsWith('ride-chat-user:'));
    }
  });

  it('sends each person one ride signal per transaction, however many rows change', async () => {
    const ride = await h.createRide();
    await h.join(ids.alice, ride);
    await h.join(ids.amy, ride);
    await h.startRide(ride);
    const since = await lastId();
    await h.finalize(ride); // one fare, three shares and two payments in one transaction
    const rides = rideSignals(await liveSince(since));
    assert.deepEqual(rides, [`ride:${ids.alice}`, `ride:${ids.amy}`, `ride:${ids.cara}`].sort());
  });

  it('stops signalling a viewer who goes stale, stops viewing or can no longer see the ride', async () => {
    const ride = await h.createRide();
    await viewing(ids.dave, 'ride', ride);
    let since = await lastId();
    await h.request(ids.bob, ride);
    assert.ok((await liveSince(since)).list.includes(`ride:${ids.dave}`));

    await h.owner(`UPDATE public.live_viewing SET seen_at = now() - interval '3 minutes' WHERE user_id = $1`, [ids.dave]);
    since = await lastId();
    await h.request(ids.walt, ride);
    assert.ok(!(await liveSince(since)).list.includes(`ride:${ids.dave}`), 'stale heartbeat');

    await viewing(ids.dave, 'ride', ride);
    await viewing(ids.dave, 'ride', ride, false);
    since = await lastId();
    await h.request(ids.rita, ride);
    assert.ok(!(await liveSince(since)).list.includes(`ride:${ids.dave}`), 'stopped viewing');

    // Leaving the community takes the ride out of view: no signals, even with a fresh row.
    await viewing(ids.dave, 'ride', ride);
    await h.call(ids.dave, 'SELECT public.leave_community($1)', [ids.a]);
    since = await lastId();
    await h.request(ids.amy, ride);
    assert.ok(!(await liveSince(since)).list.includes(`ride:${ids.dave}`), 'left the community');
    await h.owner(`UPDATE public.community_members SET status = 'active', left_at = NULL WHERE user_id = $1`, [ids.dave]);
  });

  it('a removed rider who can no longer see the ride gets no further ride signals', async () => {
    // Olga's community is the only audience, so removal takes the ride out of her view.
    await h.owner(`INSERT INTO public.community_members (community_id, user_id, status) VALUES ($1, $2, 'active')`, [ids.b, ids.cara]);
    const ride = await h.call(
      ids.cara,
      `SELECT public.create_ride_with_locations(gen_random_uuid(), 'Borivali East', 'VJTI Campus', now() + interval '3 hours',
         4, 'cab', 'equal', null, null, ARRAY[$1]::uuid[], 19.2289, 72.857208, 19.022978, 72.856978) AS id`,
      [ids.b],
    ).then((r) => r.rows[0].id);
    await h.join(ids.olga, ride);
    await viewing(ids.olga, 'ride', ride);
    await h.owner(`DELETE FROM public.community_members WHERE user_id = $1`, [ids.olga]);
    let since = await lastId();
    await h.remove(ride, ids.olga);
    const removal = await liveSince(since);
    assert.ok(!removal.list.includes(`ride:${ids.olga}`));
    assert.ok(removal.list.includes(`notification:${ids.olga}`), 'told through their own notification');
    since = await lastId();
    await h.owner(`UPDATE public.rides SET notes = 'changed' WHERE id = $1`, [ride]);
    assert.ok(!(await liveSince(since)).list.includes(`ride:${ids.olga}`));
  });

  it('signals community list viewers when rides or seats change, not for requests', async () => {
    await viewing(ids.dave, 'feed', ids.a);
    assert.equal(await sqlStateOf(viewing(ids.dave, 'feed', ids.b)), '42501', 'not a member of Beta');
    await h.owner(`INSERT INTO public.live_viewing (user_id, kind, target_id) VALUES ($1, 'feed', $2)`, [ids.olga, ids.a]);

    let since = await lastId();
    const ride = await h.createRide();
    let signals = await liveSince(since);
    assert.deepEqual(signals.list.filter((s) => s.startsWith('feed:')), [`feed:${ids.dave}`]);
    assert.deepEqual(signals.rows.find((r) => r.event === 'feed').payload, { communityId: ids.a });

    since = await lastId();
    const requestId = await h.request(ids.bob, ride);
    assert.deepEqual((await liveSince(since)).list.filter((s) => s.startsWith('feed:')), []);

    since = await lastId();
    await h.respond(requestId, true);
    assert.deepEqual((await liveSince(since)).list.filter((s) => s.startsWith('feed:')), [`feed:${ids.dave}`]);
    await viewing(ids.dave, 'feed', ids.a, false);
  });

  it('signals each new notification to its owner with its id only', async () => {
    const ride = await h.createRide();
    const requestId = await h.request(ids.bob, ride);
    const since = await lastId();
    await h.respond(requestId, true);
    const rows = (await liveSince(since)).rows.filter((r) => r.event === 'notification');
    const [latest] = await h.owner(
      'SELECT id FROM public.notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
      [ids.bob],
    );
    assert.deepEqual(
      rows.map((r) => [r.topic, r.payload]),
      [[`ride-chat-user:${ids.bob}`, { id: latest.id }]],
    );
  });

  it('carries only ids: no names, places, amounts or text', async () => {
    const rows = await h.owner('SELECT payload FROM realtime.messages WHERE event = ANY($1)', [LIVE_EVENTS]);
    assert.ok(rows.length > 10);
    for (const { payload } of rows) {
      const keys = Object.keys(payload);
      assert.equal(keys.length, 1);
      assert.ok(['rideId', 'communityId', 'id'].includes(keys[0]));
      assert.match(payload[keys[0]], UUID);
    }
  });

  it('refuses bad heartbeats and lets only the server functions send', async () => {
    assert.equal(await sqlStateOf(viewing(ids.dave, 'chat', ids.a)), '22023');
    assert.equal(await sqlStateOf(viewing(ids.dave, 'ride', null)), '22023');
    assert.equal(await sqlStateOf(h.call(ids.dave, 'SELECT * FROM public.live_viewing')), '42501');
    for (const sql of [
      `SELECT public.live_signal($1, 'ride', '{}')`,
      'SELECT public.live_ride_changed($1, true)',
      'SELECT public.live_can_see_ride($1, $1)',
    ]) {
      assert.equal(await sqlStateOf(h.call(ids.dave, sql, [ids.dave])), '42501', sql);
    }
  });

  it('account deletion clears the person’s viewing rows', async () => {
    const ride = await h.createRide();
    await viewing(ids.walt, 'ride', ride);
    await viewing(ids.walt, 'feed', ids.a);
    await h.call(ids.walt, 'SELECT * FROM public.delete_my_account()');
    assert.deepEqual(await h.owner('SELECT * FROM public.live_viewing WHERE user_id = $1', [ids.walt]), []);
  });
});
