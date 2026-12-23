// Changelog 018 (VROAM-21 part 2): ride chat safety. Chat terms before the first message,
// suspended and blocked accounts, the send rate limit, blocking and muting, reports from the
// chat with staff review (audited views, hiding a message), chat pushes (recipients, the
// 5-minute window, wording without message text, checks again at send time), the daily
// deletion job and account deletion. Run with `npm run test:db` (no Docker; see harness.mjs).
// All messages here are made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { sqlStateOf } from './harness.mjs';
import { ago, DAY, freshDatabase, helpers, ids, TERMS } from './rideChatFixtures.mjs';

const MESSAGE = 'Meet me behind the canteen, bring cash';

async function errorOf(promise) {
  try {
    await promise;
  } catch (error) {
    return { code: error.code, hint: error.hint ?? null };
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}

describe('ride chat safety', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
    for (const [userId, name] of [
      [ids.cara, 'cara'],
      [ids.alice, 'alice'],
      [ids.amy, 'amy'],
    ]) {
      await h.scalar(userId, 'SELECT public.register_my_push_device($1, $2)', [`ExponentPushToken[test-${name}]`, 'android']);
    }
  });
  // Shared database: earlier tests' messages mustn't count towards the send rate limit, and
  // earlier pushes mustn't hold back later ones.
  beforeEach(() =>
    db.exec(`UPDATE public.ride_messages SET created_at = created_at - interval '2 days';
             DELETE FROM public.ride_chat_push_state;
             DELETE FROM public.push_deliveries;
             DELETE FROM public.ride_chat_viewing;`),
  );
  after(() => db.close());

  /** Sends several messages, ageing earlier ones so the per-minute limit doesn't apply. */
  const sendMany = async (userId, ride, bodies) => {
    for (const body of bodies) {
      await h.owner(`UPDATE public.ride_messages SET created_at = created_at - interval '2 minutes' WHERE sender_id = $1`, [userId]);
      await h.send(userId, ride, body);
    }
  };
  const messageId = async (ride, body) =>
    (await h.owner('SELECT id FROM public.ride_messages WHERE ride_id = $1 AND body = $2', [ride, body]))[0].id;

  describe('chat terms', () => {
    it('asks for the current terms before the first message, and records the version', async () => {
      const ride = await h.busyRide();
      await h.owner('DELETE FROM public.chat_terms_acceptances WHERE user_id = $1', [ids.alice]);
      const s = await h.summary(ids.alice, ride);
      assert.equal(s.terms_version, TERMS);
      assert.equal(s.terms_accepted, false);
      assert.equal(await sqlStateOf(h.send(ids.alice, ride, 'Hello')), 'VRM04');
      // Reading needs no acceptance.
      assert.equal((await h.list(ids.alice, ride)).length, 2);

      assert.equal(await sqlStateOf(h.acceptTerms(ids.alice, 'ride-chat-2020-01')), 'VRM04', 'outdated version');
      assert.equal(await sqlStateOf(h.acceptTerms(ids.alice, null)), 'VRM04');
      assert.equal(await h.acceptTerms(ids.alice), TERMS);
      assert.equal(await h.acceptTerms(ids.alice), TERMS, 'accepting again changes nothing');
      const rows = await h.owner('SELECT terms_version FROM public.chat_terms_acceptances WHERE user_id = $1', [ids.alice]);
      assert.deepEqual(
        rows.map((r) => r.terms_version),
        [TERMS],
      );
      assert.equal((await h.summary(ids.alice, ride)).terms_accepted, true);
      await h.send(ids.alice, ride, 'Hello');
    });
  });

  describe('accounts and rate limit', () => {
    it('refuses suspended and blocked accounts, which can still read', async () => {
      const ride = await h.busyRide();
      for (const status of ['suspended', 'blocked']) {
        await h.owner('UPDATE public.profiles SET status = $2 WHERE id = $1', [ids.amy, status]);
        assert.equal(await sqlStateOf(h.send(ids.amy, ride, 'Let me talk')), 'VRM06', status);
        assert.equal((await h.summary(ids.amy, ride)).can_read, true);
      }
      await h.owner(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.amy]);
      await h.send(ids.amy, ride, 'Back');
    });

    it('allows 10 messages a minute and 300 a day per person, across chats', async () => {
      const ride = await h.busyRide();
      const other = await h.busyRide();
      const retryId = randomUUID();
      const first = await h.send(ids.alice, ride, 'm1', retryId);
      for (let i = 2; i <= 10; i += 1) await h.send(ids.alice, i % 2 ? ride : other, `m${i}`);
      assert.deepEqual(await errorOf(h.send(ids.alice, ride, 'm11')), { code: 'VRM05', hint: 'minute' });
      assert.deepEqual(await errorOf(h.send(ids.alice, other, 'm11')), { code: 'VRM05', hint: 'minute' });
      // A retry of a message already sent is never limited.
      assert.deepEqual(await h.send(ids.alice, ride, 'm1', retryId), first);
      // Others are not affected.
      await h.send(ids.amy, ride, 'Not limited');

      await h.owner(`UPDATE public.ride_messages SET created_at = created_at - interval '2 minutes' WHERE sender_id = $1`, [ids.alice]);
      await h.send(ids.alice, ride, 'A minute later');

      // 300 a day: add messages from earlier today directly.
      await h.owner(
        `WITH c AS (UPDATE public.ride_chats SET last_seq = last_seq + 290 WHERE ride_id = $1 RETURNING last_seq)
         INSERT INTO public.ride_messages (ride_id, seq, kind, sender_id, body, client_message_id, created_at)
         SELECT $1, c.last_seq - 290 + g, 'text', $2, 'Earlier ' || g, gen_random_uuid(), now() - interval '3 hours'
         FROM c, generate_series(1, 290) g`,
        [ride, ids.alice],
      );
      assert.deepEqual(await errorOf(h.send(ids.alice, ride, 'Too many today')), { code: 'VRM05', hint: 'day' });
      assert.equal((await h.send(ids.alice, ride, 'm1', retryId)).message_id, first.message_id);
    });
  });

  describe('blocking and muting', () => {
    it('hides a blocked person’s messages from the blocker only, without changing seats', async () => {
      const ride = await h.busyRide();
      await h.send(ids.amy, ride, 'Hi all');
      await h.send(ids.cara, ride, 'Hi Amy');
      const seats = () => h.owner('SELECT id, user_id, status FROM public.ride_members WHERE ride_id = $1 ORDER BY id', [ride]);
      const before = await seats();

      assert.equal(await h.block(ids.alice, ids.amy), true);
      assert.equal(await h.block(ids.alice, ids.amy), true, 'blocking again changes nothing');
      assert.deepEqual((await h.lines(ids.alice, ride)).slice(-2), ['text:Amy Das:(blocked)', 'text:Cara Shah:Hi Amy']);
      assert.deepEqual((await h.lines(ids.cara, ride)).slice(-2), ['text:Amy Das:Hi all', 'text:Cara Shah:Hi Amy']);
      assert.equal((await h.lines(ids.amy, ride)).at(-1), 'text:Cara Shah:Hi Amy', 'the blocked person still reads');
      assert.equal((await h.summary(ids.alice, ride)).unread_count, 1, 'blocked messages aren’t unread');
      assert.deepEqual(await seats(), before);
      assert.equal((await h.summary(ids.alice, ride)).can_send, true);
      assert.deepEqual(
        (await h.call(ids.alice, 'SELECT * FROM public.list_my_blocked_users()')).rows.map((r) => [r.user_id, r.display_name]),
        [[ids.amy, 'Amy Das']],
      );
      assert.deepEqual((await h.call(ids.cara, 'SELECT * FROM public.list_my_blocked_users()')).rows, []);

      assert.equal(await sqlStateOf(h.block(ids.alice, ids.alice)), 'VRM07');
      assert.equal(await sqlStateOf(h.block(ids.alice, randomUUID())), 'VRM07');
      assert.equal(await h.block(ids.alice, ids.amy, false), false);
      assert.equal((await h.lines(ids.alice, ride)).at(-2), 'text:Amy Das:Hi all');
    });

    it('mutes and unmutes one chat for the caller', async () => {
      const ride = await h.busyRide();
      assert.equal((await h.summary(ids.amy, ride)).muted, false);
      assert.equal(await h.mute(ids.amy, ride), true);
      assert.equal(await h.mute(ids.amy, ride), true);
      assert.equal((await h.summary(ids.amy, ride)).muted, true);
      assert.equal((await h.summary(ids.alice, ride)).muted, false);
      assert.equal(await h.mute(ids.amy, ride, false), false);
      assert.equal((await h.summary(ids.amy, ride)).muted, false);
      assert.equal(await sqlStateOf(h.mute(ids.bob, ride)), 'VRM01');
      assert.equal(await sqlStateOf(h.viewing(ids.bob, ride)), 'VRM01');
    });
  });

  describe('reports and staff review', () => {
    it('reports a message or a person, without copying the text, once while open', async () => {
      const ride = await h.busyRide();
      await h.send(ids.amy, ride, MESSAGE);
      const message = await messageId(ride, MESSAGE);
      const reportId = await h.report(ids.alice, ride, { message, reason: 'spam_scam', details: '  Asked for cash  ' });
      const [row] = await h.owner('SELECT * FROM public.reports WHERE id = $1', [reportId]);
      assert.equal(row.reporter_id, ids.alice);
      assert.equal(row.reported_user_id, ids.amy);
      assert.equal(row.ride_id, ride);
      assert.equal(row.message_id, message);
      assert.equal(row.from_ride_chat, true);
      assert.equal(row.reason, 'Ride chat: spam or a scam');
      assert.equal(row.description, 'Asked for cash');
      assert.equal(row.status, 'open');
      assert.doesNotMatch(JSON.stringify(row), /canteen/);
      assert.equal(await h.report(ids.alice, ride, { message, reason: 'threats' }), reportId, 'the open report is returned');

      const person = await h.report(ids.alice, ride, { person: ids.cara, reason: 'other' });
      assert.notEqual(person, reportId);
      const [personRow] = await h.owner('SELECT reported_user_id, message_id, description FROM public.reports WHERE id = $1', [person]);
      assert.deepEqual(personRow, { reported_user_id: ids.cara, message_id: null, description: null });
      // A rider who has left can still be reported by the people still on the ride.
      await h.leave(ids.amy, ride);
      await h.report(ids.cara, ride, { person: ids.amy, reason: 'harassment' });
    });

    it('refuses invalid reports and people without access', async () => {
      const ride = await h.busyRide();
      const other = await h.busyRide();
      await h.send(ids.amy, ride, 'Mine');
      await h.send(ids.amy, other, 'Elsewhere');
      const mine = await messageId(ride, 'Mine');
      const elsewhere = await messageId(other, 'Elsewhere');
      const [joinedLine] = await h.owner(`SELECT id FROM public.ride_messages WHERE ride_id = $1 AND kind = 'joined' LIMIT 1`, [ride]);
      const cases = [
        [ids.alice, { message: mine, reason: 'rude' }],
        [ids.alice, { message: mine, reason: null }],
        [ids.alice, { message: mine, details: 'x'.repeat(501) }],
        [ids.amy, { message: mine }],
        [ids.alice, { message: elsewhere }],
        [ids.alice, { message: joinedLine.id }],
        [ids.alice, { message: randomUUID() }],
        [ids.alice, { person: ids.dave }],
        [ids.alice, { person: ids.bob }],
        [ids.alice, { person: ids.alice }],
        [ids.alice, {}],
      ];
      for (const [userId, options] of cases) {
        assert.equal(await sqlStateOf(h.report(userId, ride, options)), 'VRM08', JSON.stringify(options).slice(0, 80));
      }
      assert.equal(await sqlStateOf(h.report(ids.bob, ride, { message: mine })), 'VRM01');
      assert.equal(await sqlStateOf(h.report(ids.dave, ride, { person: ids.amy })), 'VRM01');
      await h.report(ids.alice, ride, { message: mine, details: 'x'.repeat(500) });
    });

    it('allows 20 reports a day per person', async () => {
      const ride = await h.busyRide();
      await sendMany(
        ids.amy,
        ride,
        Array.from({ length: 20 }, (_, i) => `Spam ${i}`),
      );
      const today = Number((await h.owner('SELECT count(*) AS n FROM public.reports WHERE reporter_id = $1', [ids.cara]))[0].n);
      for (let i = today; i < 20; i += 1) {
        await h.report(ids.cara, ride, { message: await messageId(ride, `Spam ${i}`) });
      }
      assert.deepEqual(await errorOf(h.report(ids.cara, ride, { message: await messageId(ride, 'Spam 0') })).then((e) => e.code), 'VRM05');
    });

    it('shows staff the message with 5 before and after, audits each view, and hides it', async () => {
      const ride = await h.busyRide();
      await sendMany(ids.cara, ride, [1, 2, 3, 4, 5, 6].map((i) => `Before ${i}`));
      await h.send(ids.amy, ride, MESSAGE);
      await sendMany(ids.cara, ride, [1, 2, 3, 4, 5, 6].map((i) => `After ${i}`));
      const message = await messageId(ride, MESSAGE);
      const reportId = await h.report(ids.alice, ride, { message, reason: 'threats' });
      const context = (userId) => h.call(userId, 'SELECT * FROM public.admin_get_report_chat_context($1)', [reportId]).then((r) => r.rows);

      const rows = await context(ids.mod);
      assert.deepEqual(
        rows.map((r) => [r.body, r.is_reported]),
        [
          ['Before 2', false],
          ['Before 3', false],
          ['Before 4', false],
          ['Before 5', false],
          ['Before 6', false],
          [MESSAGE, true],
          ['After 1', false],
          ['After 2', false],
          ['After 3', false],
          ['After 4', false],
          ['After 5', false],
        ],
      );
      assert.equal(rows[5].sender_name, 'Amy Das');
      const audits = () =>
        h.owner(`SELECT admin_user_id, action_type, target_type, target_id, reason, metadata FROM public.admin_actions
                 WHERE target_id = $1 ORDER BY created_at, id`, [reportId]);
      assert.deepEqual(await audits(), [
        { admin_user_id: ids.mod, action_type: 'report_chat_viewed', target_type: 'report', target_id: reportId, reason: null, metadata: { messages: 11 } },
      ]);

      for (const userId of [ids.alice, ids.cara, null]) {
        assert.equal(await sqlStateOf(context(userId)), userId ? 'VRA01' : '42501');
      }
      const hide = (userId, reason, target = message) =>
        h.scalar(userId, 'SELECT public.admin_hide_ride_message($1, $2, $3)', [reportId, target, reason]);
      assert.equal(await sqlStateOf(hide(ids.alice, 'Threat')), 'VRA01');
      assert.equal(await sqlStateOf(hide(ids.mod, '')), 'VRA03');
      assert.equal(await sqlStateOf(hide(ids.mod, 'Wrong ride', randomUUID())), 'VRA02');

      const since = await h.lastSignalId();
      assert.equal(await hide(ids.mod, 'Threat towards a rider'), 'hidden');
      const { list } = await h.signalsSince(since);
      assert.deepEqual(list.sort(), [`refresh:${ids.alice}`, `refresh:${ids.amy}`, `refresh:${ids.cara}`].sort());
      for (const userId of [ids.alice, ids.amy, ids.cara]) {
        const shown = (await h.list(userId, ride)).find((m) => m.message_id === message);
        assert.deepEqual([shown.state, shown.body], ['hidden', null]);
      }
      assert.equal(await hide(ids.admin, 'Again'), 'hidden', 'hiding again changes nothing');
      const audit = await audits();
      assert.deepEqual(
        audit.map((a) => [a.action_type, a.reason, a.metadata]),
        [
          ['report_chat_viewed', null, { messages: 11 }],
          ['report_message_hidden', 'Threat towards a rider', { message_id: message }],
        ],
      );
      assert.doesNotMatch(JSON.stringify(audit), /canteen/);
      // Staff still see the hidden text while it is kept.
      const after = (await context(ids.admin)).find((r) => r.is_reported);
      assert.deepEqual([after.body, after.hidden], [MESSAGE, true]);
    });

    it('centres a report about a person on their last message, and refuses other reports', async () => {
      const ride = await h.busyRide();
      await h.send(ids.amy, ride, 'First from Amy');
      await h.send(ids.amy, ride, 'Last from Amy');
      await h.send(ids.cara, ride, 'Reply');
      const reportId = await h.report(ids.alice, ride, { person: ids.amy });
      const rows = (await h.call(ids.mod, 'SELECT * FROM public.admin_get_report_chat_context($1)', [reportId])).rows;
      assert.deepEqual(
        rows.filter((r) => r.kind === 'text').map((r) => r.body),
        ['First from Amy', 'Last from Amy', 'Reply'],
      );
      assert.equal(rows.some((r) => r.is_reported), false);
      const [{ id: plain }] = await h.owner(
        `INSERT INTO public.reports (reporter_id, reported_user_id, reason) VALUES ($1, $2, 'Profile') RETURNING id`,
        [ids.alice, ids.amy],
      );
      assert.equal(await sqlStateOf(h.call(ids.mod, 'SELECT * FROM public.admin_get_report_chat_context($1)', [plain])), 'VRA02');
    });
  });

  describe('pushes', () => {
    const chatQueue = (ride) =>
      h.owner(
        `SELECT d.user_id, q.status, q.notification_id FROM public.push_deliveries q
         JOIN public.push_devices d ON d.id = q.device_id WHERE q.chat_ride_id = $1 ORDER BY d.user_id`,
        [ride],
      );
    const claimChat = async (ride) =>
      (await h.asService('SELECT * FROM public.claim_push_deliveries(100)')).filter((r) => r.ride_id === ride && r.notification_type === 'ride_chat');
    const userOfToken = (token) => ({ 'ExponentPushToken[test-alice]': 'alice', 'ExponentPushToken[test-amy]': 'amy', 'ExponentPushToken[test-cara]': 'cara' })[token];

    it('queues one push per phone for the others, names the sender and ride, never the text', async () => {
      const ride = await h.busyRide();
      const bell = async () => Number((await h.owner('SELECT count(*) AS n FROM public.notifications'))[0].n);
      const before = await bell();
      await h.send(ids.cara, ride, MESSAGE);
      assert.equal(await bell(), before, 'no bell item for a chat message');
      assert.deepEqual(await chatQueue(ride), [
        { user_id: ids.alice, status: 'queued', notification_id: null },
        { user_id: ids.amy, status: 'queued', notification_id: null },
      ]);
      const claimed = await claimChat(ride);
      assert.deepEqual(
        claimed.map((r) => [userOfToken(r.token), r.title, r.body, r.notification_id]).sort(),
        [
          ['alice', 'Cara Shah wrote in your ride to VJTI Campus', 'Open the ride chat to read it.', null],
          ['amy', 'Cara Shah wrote in your ride to VJTI Campus', 'Open the ride chat to read it.', null],
        ],
      );
      assert.doesNotMatch(JSON.stringify(claimed), /canteen/);
    });

    it('sends at most one push per person per ride every 5 minutes, counting unread messages', async () => {
      const ride = await h.busyRide();
      await h.send(ids.cara, ride, 'One');
      await h.send(ids.cara, ride, 'Two');
      await h.send(ids.alice, ride, 'Three');
      // Alice: one row (Cara's first message); Amy: one row; Cara: one row (Alice's message).
      assert.deepEqual(
        (await chatQueue(ride)).map((r) => r.user_id).sort(),
        [ids.alice, ids.amy, ids.cara].sort(),
      );
      const claimed = await claimChat(ride);
      const byUser = Object.fromEntries(claimed.map((r) => [userOfToken(r.token), [r.title, r.body]]));
      assert.deepEqual(byUser, {
        alice: ['New messages in your ride to VJTI Campus', '2 new messages. Open the ride chat to read them.'],
        amy: ['New messages in your ride to VJTI Campus', '3 new messages. Open the ride chat to read them.'],
        cara: ['Alice Iyer wrote in your ride to VJTI Campus', 'Open the ride chat to read it.'],
      });
      await h.send(ids.cara, ride, 'Four');
      assert.equal((await chatQueue(ride)).filter((r) => r.status === 'queued').length, 0, 'within 5 minutes');
      await h.owner(`UPDATE public.ride_chat_push_state SET last_pushed_at = now() - interval '6 minutes' WHERE ride_id = $1`, [ride]);
      await h.send(ids.cara, ride, 'Five');
      assert.deepEqual(
        (await chatQueue(ride)).filter((r) => r.status === 'queued').map((r) => r.user_id).sort(),
        [ids.alice, ids.amy].sort(),
      );
    });

    it('skips people who muted the chat, have it open, or blocked the sender', async () => {
      const ride = await h.busyRide();
      await h.mute(ids.amy, ride);
      await h.viewing(ids.alice, ride);
      await h.block(ids.cara, ids.alice);
      await h.send(ids.cara, ride, 'Hello');
      await h.send(ids.alice, ride, 'Hi');
      assert.deepEqual(await chatQueue(ride), []);
      // A viewing heartbeat older than 45 seconds no longer counts; closing the screen ends it.
      await h.owner(`UPDATE public.ride_chat_viewing SET seen_at = now() - interval '1 minute' WHERE ride_id = $1`, [ride]);
      await h.send(ids.amy, ride, 'Anyone?');
      // Cara blocked Alice, not Amy, so Cara gets this one.
      assert.deepEqual((await chatQueue(ride)).map((r) => r.user_id), [ids.alice, ids.cara]);
      await h.block(ids.cara, ids.alice, false);
      await h.mute(ids.amy, ride, false);
    });

    it('checks again when sending: removed riders and people who already read get nothing', async () => {
      const ride = await h.busyRide();
      await h.send(ids.cara, ride, 'Before removal');
      assert.equal((await chatQueue(ride)).length, 2);
      await h.remove(ride, ids.amy);
      await h.markRead(ids.alice, ride, 999);
      assert.deepEqual(await claimChat(ride), []);
      assert.deepEqual(await chatQueue(ride), [], 'the rows are deleted');
    });
  });

  describe('deletion job and account deletion', () => {
    const purge = () => h.owner('SELECT * FROM public.purge_ride_chats()').then((r) => r[0]);
    const endedDaysAgo = (ride, days) =>
      h.owner('UPDATE public.ride_chats SET ended_at = $2 WHERE ride_id = $1', [ride, ago(days * DAY)]);
    const resolve = async (reportId, daysAgo) => {
      await h.scalar(ids.mod, 'SELECT public.admin_update_report($1, $2, $3)', [reportId, 'resolved', 'Handled']);
      await h.owner('UPDATE public.reports SET resolved_at = $2 WHERE id = $1', [reportId, ago(daysAgo * DAY)]);
    };

    it('deletes messages 10 days after closing, keeping reported ones until 30 days after review', async () => {
      await purge();
      const ride = await h.busyRide();
      for (const body of ['Plain', 'Open report', 'Closed long ago', 'Closed recently']) await h.send(ids.amy, ride, body);
      const openReport = await h.report(ids.alice, ride, { message: await messageId(ride, 'Open report') });
      const oldReport = await h.report(ids.alice, ride, { message: await messageId(ride, 'Closed long ago') });
      const recentReport = await h.report(ids.alice, ride, { message: await messageId(ride, 'Closed recently') });
      await resolve(oldReport, 31);
      await resolve(recentReport, 29);
      await h.mute(ids.amy, ride);
      await h.markRead(ids.alice, ride, 3);
      await h.cancelRide(ride);
      const keep = async () =>
        h.owner(`SELECT
          (SELECT count(*)::int FROM public.rides) AS rides,
          (SELECT count(*)::int FROM public.ride_members) AS seats,
          (SELECT count(*)::int FROM public.reports) AS reports,
          (SELECT count(*)::int FROM public.admin_actions) AS audit`);
      const kept = await keep();

      await endedDaysAgo(ride, 9);
      assert.deepEqual(await purge(), { messages_deleted: 0, texts_cleared: 0, chats_purged: 0 }, 'still readable');

      await endedDaysAgo(ride, 11);
      assert.deepEqual(await purge(), { messages_deleted: 4, texts_cleared: 0, chats_purged: 1 }, '2 joined lines, Plain, Closed long ago');
      const left = await h.owner('SELECT body FROM public.ride_messages WHERE ride_id = $1 ORDER BY seq', [ride]);
      assert.deepEqual(
        left.map((m) => m.body),
        ['Open report', 'Closed recently'],
      );
      // Only staff see what is kept.
      assert.equal(await sqlStateOf(h.list(ids.alice, ride)), 'VRM01');
      const staffView = (await h.call(ids.mod, 'SELECT * FROM public.admin_get_report_chat_context($1)', [openReport])).rows;
      assert.equal(staffView.find((r) => r.is_reported).body, 'Open report');
      const [old] = await h.owner('SELECT message_id FROM public.reports WHERE id = $1', [oldReport]);
      assert.equal(old.message_id, null, 'the report stays, without its deleted message');
      for (const table of ['ride_chat_reads', 'ride_chat_mutes']) {
        assert.equal((await h.owner(`SELECT count(*)::int AS n FROM public.${table} WHERE ride_id = $1`, [ride]))[0].n, 0, table);
      }

      assert.deepEqual(await purge(), { messages_deleted: 0, texts_cleared: 0, chats_purged: 0 }, 'running again changes nothing');
      await resolve(openReport, 31);
      await h.owner('UPDATE public.reports SET resolved_at = $2 WHERE id = $1', [recentReport, ago(31 * DAY)]);
      assert.deepEqual(await purge(), { messages_deleted: 2, texts_cleared: 0, chats_purged: 1 });
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.ride_messages WHERE ride_id = $1', [ride]))[0].n, 0);
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.ride_chats WHERE ride_id = $1', [ride]))[0].n, 1);
      const now = await keep();
      assert.deepEqual(
        { ...now[0], audit: kept[0].audit },
        kept[0],
        'rides, seats and reports are never deleted',
      );
      const runs = await h.owner('SELECT * FROM public.ride_chat_purge_runs ORDER BY id DESC LIMIT 1');
      assert.deepEqual(Object.keys(runs[0]).sort(), ['chats_purged', 'id', 'messages_deleted', 'ran_at', 'texts_cleared']);
    });

    it('clears a deleted account’s message text unless an open report needs it', async () => {
      const ride = await h.busyRide();
      // Amy is on the earlier tests' rides too; account deletion needs no upcoming ride.
      await h.owner(
        `UPDATE public.rides SET status = 'cancelled' WHERE id <> $1 AND status IN ('open', 'locked', 'in_progress')`,
        [ride],
      );
      await h.send(ids.amy, ride, 'Ordinary');
      await h.send(ids.amy, ride, 'Reported');
      await h.block(ids.amy, ids.cara);
      await h.mute(ids.amy, ride);
      const reportId = await h.report(ids.alice, ride, { message: await messageId(ride, 'Reported') });
      await h.leave(ids.amy, ride);
      assert.equal(await h.scalar(ids.amy, 'SELECT public.delete_my_account()'), 'deleted');

      assert.deepEqual((await h.lines(ids.cara, ride)).slice(-3), [
        'text:Deleted user:(removed)',
        'text:Deleted user:Reported',
        'left:Deleted user',
      ]);
      for (const table of ['user_blocks', 'ride_chat_mutes', 'chat_terms_acceptances']) {
        const column = table === 'user_blocks' ? 'blocker_id' : 'user_id';
        assert.equal((await h.owner(`SELECT count(*)::int AS n FROM public.${table} WHERE ${column} = $1`, [ids.amy]))[0].n, 0, table);
      }
      assert.equal((await h.summary(ids.cara, ride)).unread_count >= 0, true);

      // Once the report is closed, the daily job clears the rest.
      await h.scalar(ids.mod, 'SELECT public.admin_update_report($1, $2, $3)', [reportId, 'dismissed', 'Not a violation']);
      const result = await purge();
      assert.equal(result.texts_cleared, 1);
      assert.deepEqual((await h.lines(ids.cara, ride)).slice(-2), ['text:Deleted user:(removed)', 'left:Deleted user']);
    });
  });
});
