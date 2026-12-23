// Changelog 018 (VROAM-21 part 1): one group chat per ride. Checks every role and ride status
// through the client functions, direct table reads and live-update signals (realtime.messages
// rows and their access policy), leaving/removal/acceptance again, system lines, retries,
// order and paging, unread counts, the 30-day and 10-day boundaries, and the
// apply/rollback/re-apply round trip. Safety features (terms, blocking, reports, pushes,
// deletion) are in rideChatSafety.dbtest.mjs. Run with `npm run test:db` (no Docker; see
// harness.mjs). All messages here are made up.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { applyChangesets, rollbackChangesets, sqlStateOf } from './harness.mjs';
import { ago, DAY, freshDatabase, helpers, ids, MINUTE, vroam21 } from './rideChatFixtures.mjs';

const OUTSIDERS = { bob: ids.bob, rita: ids.rita, walt: ids.walt, dave: ids.dave, olga: ids.olga, admin: ids.admin };

describe('changelog 018 round trip', () => {
  it('applies, rolls back, and re-applies (re-creating chats for existing rides)', async () => {
    const db = await freshDatabase();
    const h = helpers(db);
    try {
      assert.deepEqual(
        vroam21.map((cs) => cs.id),
        [
          'vroam:059-ride-chat-tables',
          'vroam:060-ride-chat-rules',
          'vroam:061-ride-chat-functions',
          'vroam:062-ride-chat-realtime-policy',
          'vroam:063-ride-chat-reports',
          'vroam:064-ride-chat-push',
          'vroam:065-ride-chat-retention',
        ],
      );
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public'
               AND tablename IN ('ride_chats', 'ride_messages', 'ride_chat_reads', 'chat_terms_acceptances',
                 'ride_chat_mutes', 'user_blocks', 'ride_chat_viewing', 'ride_chat_push_state',
                 'ride_chat_purge_runs')) AS tables,
            (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('rides_create_chat',
               'rides_record_chat_end', 'ride_members_chat_joined', 'ride_members_chat_left',
               'ride_messages_queue_chat_push', 'account_deletions_clear_chat')) AS triggers,
            (SELECT count(*)::int FROM pg_proc WHERE proname LIKE 'ride_chat_%' OR proname IN ('create_ride_chat',
               'record_ride_chat_end', 'send_ride_message', 'list_ride_messages', 'get_ride_chat_summary',
               'mark_ride_chat_read', 'accept_ride_chat_terms', 'set_ride_chat_muted', 'set_ride_chat_viewing',
               'set_user_blocked', 'list_my_blocked_users', 'report_ride_chat', 'admin_get_report_chat_context',
               'admin_hide_ride_message', 'queue_ride_chat_push', 'purge_ride_chats',
               'clear_deleted_account_chat_data')) AS functions,
            (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'realtime') AS policies,
            (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public'
               AND (table_name, column_name) IN (('reports', 'message_id'), ('reports', 'from_ride_chat'),
                 ('push_deliveries', 'chat_ride_id'))) AS columns,
            (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'push_deliveries' AND column_name = 'notification_id') AS notification_optional,
            (SELECT prosrc LIKE '%ride_chat%' FROM pg_proc WHERE proname = 'claim_push_deliveries') AS claims_chat,
            (SELECT has_function_privilege('service_role', 'public.claim_push_deliveries(integer)', 'EXECUTE')) AS service_claims`)
        ).rows[0];
      const applied = {
        tables: 9,
        triggers: 6,
        functions: 28,
        policies: 1,
        columns: 3,
        notification_optional: 'YES',
        claims_chat: true,
        service_claims: true,
      };
      assert.deepEqual(await state(), applied);

      const open = await h.createRide();
      await h.join(ids.alice, open);
      await h.send(ids.alice, open, 'Hello');
      const completed = await h.createRide();
      await h.startRide(completed);
      await h.finalize(completed);
      await h.complete(completed);
      const cancelled = await h.createRide();
      await h.cancelRide(cancelled);

      await rollbackChangesets(db, vroam21);
      // The push dispatcher's claim function is back to its changelog 015 version, still
      // callable by the Edge Function.
      assert.deepEqual(await state(), {
        tables: 0,
        triggers: 0,
        functions: 0,
        policies: 0,
        columns: 0,
        notification_optional: 'NO',
        claims_chat: false,
        service_claims: true,
      });
      // The rides themselves are untouched.
      assert.equal((await h.owner('SELECT count(*)::int AS n FROM public.rides'))[0].n, 3);

      await applyChangesets(db, vroam21);
      assert.deepEqual(await state(), applied);
      const chats = await h.owner(
        `SELECT c.ride_id, c.last_seq, c.end_reason, c.ended_at IS NOT NULL AS ended,
                (r.status = 'completed' AND c.ended_at = r.completed_at) AS at_completion
         FROM public.ride_chats c JOIN public.rides r ON r.id = c.ride_id`,
      );
      const byRide = Object.fromEntries(chats.map((c) => [c.ride_id, c]));
      assert.deepEqual(
        [byRide[open], byRide[completed], byRide[cancelled]].map((c) => [c.last_seq, c.end_reason, c.ended]),
        [
          [0, null, false],
          [0, 'completed', true],
          [0, 'cancelled', true],
        ],
      );
      assert.equal(byRide[completed].at_completion, true);
      // A chat works again after re-applying (terms acceptances went with the rollback).
      await h.acceptTerms(ids.alice);
      assert.equal((await h.send(ids.alice, open, 'Back again')).seq, 1);
    } finally {
      await db.close();
    }
  });
});

describe('ride chat', () => {
  let db;
  let h;
  before(async () => {
    db = await freshDatabase();
    h = helpers(db);
  });
  // The tests share one database; earlier tests' messages mustn't count towards the send rate
  // limit (tested in rideChatSafety.dbtest.mjs).
  beforeEach(() => h.owner(`UPDATE public.ride_messages SET created_at = created_at - interval '2 days'`));
  after(() => db.close());

  describe('who can use it', () => {
    it('lets the creator and accepted riders send, read and see a summary', async () => {
      const ride = await h.busyRide();
      const first = await h.send(ids.cara, ride, 'Meet at gate 1');
      const second = await h.send(ids.alice, ride, 'On my way');
      const third = await h.send(ids.amy, ride, 'Five minutes late');
      assert.deepEqual([first.seq, second.seq, third.seq].map(Number), [3, 4, 5], 'after the two joined lines');
      for (const userId of [ids.cara, ids.alice, ids.amy]) {
        assert.deepEqual(await h.lines(userId, ride), [
          'joined:Alice Iyer',
          'joined:Amy Das',
          'text:Cara Shah:Meet at gate 1',
          'text:Alice Iyer:On my way',
          'text:Amy Das:Five minutes late',
        ]);
        const s = await h.summary(userId, ride);
        assert.equal(s.can_read, true);
        assert.equal(s.can_send, true);
        assert.equal(s.close_reason, null);
        assert.equal(s.closes_at, null);
        assert.equal(s.delete_on, null);
        assert.equal(Number(s.last_seq), 5);
      }
      const rows = await h.list(ids.alice, ride);
      assert.deepEqual(
        rows.map((m) => m.sender_is_creator),
        [false, false, true, false, false],
      );
      assert.deepEqual(Object.keys(rows[0]).sort(), [
        'body',
        'client_message_id',
        'created_at',
        'kind',
        'message_id',
        'sender_id',
        'sender_is_creator',
        'sender_name',
        'sender_photo_url',
        'seq',
        'state',
      ]);
      assert.deepEqual(new Set(rows.map((m) => m.state)), new Set(['visible']));
    });

    it('refuses pending, rejected and withdrawn requesters, other members, outsiders and staff', async () => {
      const ride = await h.busyRide();
      await h.send(ids.cara, ride, 'Riders only');
      for (const [name, userId] of Object.entries(OUTSIDERS)) {
        assert.equal(await sqlStateOf(h.send(userId, ride, 'Let me in')), 'VRM01', `${name} send`);
        assert.equal(await sqlStateOf(h.list(userId, ride)), 'VRM01', `${name} list`);
        assert.equal(await sqlStateOf(h.markRead(userId, ride, 1)), 'VRM01', `${name} mark read`);
        assert.deepEqual(
          await h.summary(userId, ride),
          {
            can_read: false,
            can_send: false,
            close_reason: null,
            closes_at: null,
            delete_on: null,
            last_seq: null,
            unread_count: null,
            muted: null,
            terms_version: null,
            terms_accepted: null,
          },
          `${name} summary`,
        );
      }
      assert.equal(await sqlStateOf(h.send(ids.alice, randomUUID(), 'No such ride')), 'VRM01');
    });

    it('refuses signed-out callers', async () => {
      const ride = await h.createRide();
      for (const sql of [
        `SELECT * FROM public.send_ride_message('${ride}', '${randomUUID()}', 'Hi')`,
        `SELECT * FROM public.list_ride_messages('${ride}')`,
        `SELECT * FROM public.get_ride_chat_summary('${ride}')`,
        `SELECT public.mark_ride_chat_read('${ride}', 1)`,
        `SELECT public.accept_ride_chat_terms('ride-chat-2026-12')`,
        `SELECT public.set_ride_chat_muted('${ride}', true)`,
        `SELECT public.set_ride_chat_viewing('${ride}', true)`,
        `SELECT public.set_user_blocked('${ids.alice}', true)`,
        `SELECT * FROM public.list_my_blocked_users()`,
        `SELECT public.report_ride_chat('${ride}', NULL, '${ids.cara}', 'spam_scam', NULL)`,
      ]) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
    });

    it('gives clients no direct access to the chat tables', async () => {
      const ride = await h.busyRide();
      await h.send(ids.alice, ride, 'Private');
      for (const table of [
        'ride_chats',
        'ride_messages',
        'ride_chat_reads',
        'chat_terms_acceptances',
        'ride_chat_mutes',
        'user_blocks',
        'ride_chat_viewing',
        'ride_chat_push_state',
        'ride_chat_purge_runs',
      ]) {
        for (const userId of [ids.cara, ids.alice, null]) {
          assert.equal(await sqlStateOf(h.call(userId, `SELECT * FROM public.${table}`)), '42501', `${table} select`);
          assert.equal(await sqlStateOf(h.call(userId, `DELETE FROM public.${table}`)), '42501', `${table} delete`);
        }
      }
      assert.equal(
        await sqlStateOf(
          h.call(ids.alice, `INSERT INTO public.ride_messages (ride_id, seq, kind, sender_id, body, client_message_id)
                             VALUES ('${ride}', 99, 'text', '${ids.cara}', 'Fake', '${randomUUID()}')`),
        ),
        '42501',
      );
      assert.equal(
        await sqlStateOf(h.call(ids.alice, `UPDATE public.ride_messages SET body = 'Edited'`)),
        '42501',
      );
      for (const fn of [
        `public.ride_chat_append('${ride}', 'text', '${ids.cara}', 'Fake', '${randomUUID()}')`,
        `public.ride_chat_can_read('${ride}', '${ids.alice}')`,
        `public.ride_chat_signal_user('${ids.alice}', '${ride}', 'message', 1)`,
        `public.ride_chat_push_recipients('${ride}', NULL)`,
        `public.ride_chat_push_text('${ride}', '${ids.alice}')`,
        `public.ride_chat_report_reason_label('spam_scam')`,
        'public.purge_ride_chats()',
      ]) {
        assert.equal(await sqlStateOf(h.call(ids.alice, `SELECT ${fn}`)), '42501', fn);
      }
    });

    it('can’t send as someone else: the sender is always the caller', async () => {
      const ride = await h.busyRide();
      await h.send(ids.alice, ride, 'From Alice');
      const [message] = (await h.list(ids.cara, ride)).slice(-1);
      assert.equal(message.sender_id, ids.alice);
    });
  });

  describe('live-update signals', () => {
    it('signals only the people who can read, each on their own channel, with no content', async () => {
      const ride = await h.busyRide();
      const since = await h.lastSignalId();
      const sent = await h.send(ids.alice, ride, 'Secret plan');
      const { rows, list } = await h.signalsSince(since);
      assert.deepEqual(list.sort(), [`message:${ids.alice}`, `message:${ids.amy}`, `message:${ids.cara}`].sort());
      for (const row of rows) {
        assert.equal(row.private, true);
        assert.deepEqual(row.payload, { rideId: ride, seq: Number(sent.seq) });
        assert.doesNotMatch(JSON.stringify(row), /Secret plan|Alice/);
      }
    });

    it('lets a signed-in user receive only on their own channel', async () => {
      const ride = await h.busyRide();
      await h.send(ids.cara, ride, 'Ping');
      const visible = (userId, topic) =>
        db.transaction(async (tx) => {
          await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
          await tx.query(`SELECT set_config('realtime.topic', $1, true)`, [topic]);
          await tx.exec('SET LOCAL ROLE authenticated');
          return (await tx.query(`SELECT count(*)::int AS n FROM realtime.messages WHERE topic = $1`, [topic])).rows[0].n;
        });
      assert.ok((await visible(ids.alice, `ride-chat-user:${ids.alice}`)) > 0, 'own channel');
      assert.equal(await visible(ids.bob, `ride-chat-user:${ids.alice}`), 0, 'someone else’s channel');
      assert.equal(await visible(ids.alice, `ride-chat-user:${ids.bob}`), 0, 'someone else’s channel');
      assert.equal(await visible(ids.alice, `ride-chat:${ride}`), 0, 'a made-up ride channel');
      // Nobody can broadcast on these channels from the app.
      const insert = db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ids.alice, role: 'authenticated' })]);
        await tx.exec('SET LOCAL ROLE authenticated');
        await tx.query(`INSERT INTO realtime.messages (topic, extension, payload, event) VALUES ($1, 'broadcast', '{}', 'message')`, [
          `ride-chat-user:${ids.amy}`,
        ]);
      });
      assert.equal(await sqlStateOf(insert), '42501');
      const anon = db.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE anon');
        await tx.query('SELECT count(*) FROM realtime.messages');
      });
      assert.equal(await sqlStateOf(anon), '42501');
    });
  });

  describe('leaving, removal and acceptance again', () => {
    it('a rider who leaves loses access at once; their messages stay with their name', async () => {
      const ride = await h.busyRide();
      await h.send(ids.alice, ride, 'See you there');
      const since = await h.lastSignalId();
      await h.leave(ids.alice, ride);
      const { list, rows } = await h.signalsSince(since);
      // The line about Alice reaches the others; Alice's own channel gets an access signal.
      assert.deepEqual(list.sort(), [`access:${ids.alice}`, `message:${ids.amy}`, `message:${ids.cara}`].sort());
      assert.deepEqual(rows.find((r) => r.event === 'access').payload, { rideId: ride, seq: 4 });

      assert.equal(await sqlStateOf(h.list(ids.alice, ride)), 'VRM01');
      assert.equal(await sqlStateOf(h.send(ids.alice, ride, 'Wait')), 'VRM01');
      assert.equal((await h.summary(ids.alice, ride)).can_read, false);
      assert.deepEqual((await h.lines(ids.cara, ride)).slice(-2), ['text:Alice Iyer:See you there', 'left:Alice Iyer']);

      const later = await h.lastSignalId();
      await h.send(ids.cara, ride, 'Alice left');
      assert.deepEqual((await h.signalsSince(later)).list.sort(), [`message:${ids.amy}`, `message:${ids.cara}`].sort());
    });

    it('a removed rider loses access; accepted again, they see the whole history', async () => {
      const ride = await h.busyRide();
      await h.send(ids.amy, ride, 'Before');
      const since = await h.lastSignalId();
      await h.remove(ride, ids.amy);
      assert.deepEqual((await h.signalsSince(since)).list.sort(), [`access:${ids.amy}`, `message:${ids.alice}`, `message:${ids.cara}`].sort());
      assert.equal(await sqlStateOf(h.list(ids.amy, ride)), 'VRM01');
      await h.send(ids.cara, ride, 'While Amy was away');

      // Removed riders can't request again, so leaving and rejoining shows re-acceptance.
      await h.leave(ids.alice, ride);
      await h.send(ids.cara, ride, 'While Alice was away');
      const rejoin = await h.lastSignalId();
      await h.join(ids.alice, ride);
      assert.ok((await h.signalsSince(rejoin)).list.includes(`access:${ids.alice}`));
      assert.deepEqual(await h.lines(ids.alice, ride), [
        'joined:Alice Iyer',
        'joined:Amy Das',
        'text:Amy Das:Before',
        'removed:Amy Das',
        'text:Cara Shah:While Amy was away',
        'left:Alice Iyer',
        'text:Cara Shah:While Alice was away',
        'joined:Alice Iyer',
      ]);
      assert.equal((await h.send(ids.alice, ride, 'Back')).seq > 0, true);
    });

    it('adds no line for the creator’s own seat', async () => {
      const ride = await h.createRide();
      assert.deepEqual(await h.lines(ids.cara, ride), []);
      assert.equal(Number((await h.summary(ids.cara, ride)).last_seq), 0);
    });
  });

  describe('messages', () => {
    it('a retry with the same message id returns the first copy, never a duplicate', async () => {
      const ride = await h.busyRide();
      const clientId = randomUUID();
      const first = await h.send(ids.alice, ride, 'Only once', clientId);
      const since = await h.lastSignalId();
      const again = await h.send(ids.alice, ride, 'Only once', clientId);
      assert.deepEqual(again, first);
      assert.deepEqual((await h.signalsSince(since)).list, [], 'a retry signals nobody');
      assert.equal((await h.lines(ids.cara, ride)).filter((l) => l.endsWith('Only once')).length, 1);
      // Each person sees the client message id of their own messages only.
      const own = (rows) => rows.filter((m) => m.body === 'Only once').map((m) => m.client_message_id);
      assert.deepEqual(own(await h.list(ids.alice, ride)), [clientId]);
      assert.deepEqual(own(await h.list(ids.cara, ride)), [null]);
      // The same id from someone else is a different message.
      const amys = await h.send(ids.amy, ride, 'Mine', clientId);
      assert.notEqual(amys.message_id, first.message_id);
      assert.equal(await sqlStateOf(h.send(ids.alice, ride, 'No id', null)), '22023');
    });

    it('trims text and allows 1 to 1,000 characters', async () => {
      const ride = await h.busyRide();
      await h.send(ids.alice, ride, '  \n Gate 2 instead \t ');
      assert.equal((await h.lines(ids.alice, ride)).at(-1), 'text:Alice Iyer:Gate 2 instead');
      for (const body of ['', '   ', '\n\t', null, 'x'.repeat(1001)]) {
        assert.equal(await sqlStateOf(h.send(ids.alice, ride, body)), 'VRM03', JSON.stringify(body)?.slice(0, 20));
      }
      await h.send(ids.alice, ride, 'y'.repeat(1000));
      // Characters, not bytes: 1,000 emoji fit.
      await h.send(ids.alice, ride, '🚕'.repeat(1000));
      assert.equal(await sqlStateOf(h.send(ids.alice, ride, '🚕'.repeat(1001))), 'VRM03');
      // Links and markup are stored exactly as typed (the app shows them as plain text).
      await h.send(ids.alice, ride, 'https://example.com <b>hi</b>');
      assert.equal((await h.lines(ids.alice, ride)).at(-1), 'text:Alice Iyer:https://example.com <b>hi</b>');
    });

    it('keeps order and pages: latest, older (scrolling up) and newer (catching up)', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride);
      for (let i = 1; i <= 7; i += 1) await h.send(i % 2 ? ids.alice : ids.cara, ride, `m${i}`);
      const seqs = (rows) => rows.map((m) => Number(m.seq));
      assert.deepEqual(seqs(await h.list(ids.alice, ride)), [1, 2, 3, 4, 5, 6, 7, 8]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { limit: 3 })), [6, 7, 8]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { before: 6, limit: 3 })), [3, 4, 5]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { before: 3, limit: 3 })), [1, 2]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { after: 5 })), [6, 7, 8]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { after: 2, limit: 2 })), [3, 4]);
      assert.deepEqual(seqs(await h.list(ids.alice, ride, { after: 8 })), []);
      assert.equal((await h.list(ids.alice, ride, { limit: 0 })).length, 1, 'at least one');
      assert.equal((await h.list(ids.alice, ride, { limit: 500 })).length, 8, 'at most 100');
    });

    it('counts others’ unread messages and only moves the read position forward', async () => {
      const ride = await h.busyRide();
      await h.send(ids.cara, ride, 'One');
      await h.send(ids.cara, ride, 'Two');
      await h.send(ids.alice, ride, 'Mine');
      assert.equal((await h.summary(ids.alice, ride)).unread_count, 2, 'own messages and system lines don’t count');
      assert.equal((await h.summary(ids.amy, ride)).unread_count, 3);
      assert.equal(Number(await h.markRead(ids.alice, ride, 3)), 3);
      assert.equal((await h.summary(ids.alice, ride)).unread_count, 1);
      assert.equal(Number(await h.markRead(ids.alice, ride, 1)), 3, 'never backwards');
      assert.equal(Number(await h.markRead(ids.alice, ride, 999)), 5, 'never past the last message');
      assert.equal((await h.summary(ids.alice, ride)).unread_count, 0);
      assert.equal(Number(await h.markRead(ids.amy, ride, -4)), 0);
    });

    it('a message changes nothing about the ride, seats or payments', async () => {
      const ride = await h.busyRide();
      const snapshot = () =>
        h.owner(
          `SELECT (SELECT row_to_json(r)::text FROM public.rides r WHERE r.id = $1) AS ride,
                  (SELECT json_agg(m ORDER BY m.id)::text FROM public.ride_members m WHERE m.ride_id = $1) AS seats,
                  (SELECT count(*)::int FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id
                   WHERE s.ride_id = $1) AS payments,
                  (SELECT count(*)::int FROM public.notifications) AS notifications`,
          [ride],
        );
      const before = await snapshot();
      await h.send(ids.alice, ride, 'Paid you ₹200, confirm please');
      assert.deepEqual(await snapshot(), before);
    });
  });

  describe('ride statuses and closing', () => {
    it('stays open while the ride is open, locked, in progress or awaiting settlement', async () => {
      const ride = await h.createRide(2);
      await h.join(ids.alice, ride);
      assert.equal(await h.status(ride), 'locked');
      await h.send(ids.alice, ride, 'Locked');
      await h.startRide(ride);
      await h.send(ids.alice, ride, 'In progress');
      await h.finalize(ride);
      assert.equal(await h.status(ride), 'awaiting_settlement');
      await h.send(ids.alice, ride, 'Settling');
      assert.equal((await h.summary(ids.alice, ride)).can_send, true);
    });

    it('closes on completion: nobody sends, seated people read until 10 days later', async () => {
      const ride = await h.createRide();
      await h.join(ids.alice, ride);
      await h.send(ids.alice, ride, 'Almost there');
      await h.startRide(ride);
      await h.finalize(ride);
      await h.payAndConfirm(ride, ids.alice);
      const since = await h.lastSignalId();
      await h.complete(ride);
      const { list, rows } = await h.signalsSince(since);
      assert.deepEqual(
        list.filter((l) => l.startsWith('closed')).sort(),
        [`closed:${ids.alice}`, `closed:${ids.cara}`].sort(),
      );
      assert.deepEqual(rows.find((r) => r.event === 'closed').payload, { rideId: ride, seq: 2 });

      const [{ completed_at: completedAt }] = await h.owner('SELECT completed_at FROM public.rides WHERE id = $1', [ride]);
      for (const userId of [ids.cara, ids.alice]) {
        assert.equal(await sqlStateOf(h.send(userId, ride, 'Too late')), 'VRM02');
        const s = await h.summary(userId, ride);
        assert.equal(s.can_read, true);
        assert.equal(s.can_send, false);
        assert.equal(s.close_reason, 'completed');
        assert.equal(s.closes_at.getTime(), completedAt.getTime());
        assert.equal(s.delete_on.getTime(), completedAt.getTime() + 10 * DAY);
        assert.deepEqual(await h.lines(userId, ride), ['joined:Alice Iyer', 'text:Alice Iyer:Almost there']);
      }
      // A retry of a message sent before closing still returns the first copy.
      const clientId = randomUUID();
      const ride2 = await h.createRide();
      await h.join(ids.alice, ride2);
      const first = await h.send(ids.alice, ride2, 'Before cancel', clientId);
      await h.cancelRide(ride2);
      assert.deepEqual(await h.send(ids.alice, ride2, 'Before cancel', clientId), first);
    });

    it('closes on cancellation, and no line is added for later seat changes', async () => {
      const ride = await h.busyRide();
      await h.cancelRide(ride);
      const s = await h.summary(ids.amy, ride);
      assert.equal(s.close_reason, 'cancelled');
      assert.equal(s.can_send, false);
      assert.equal(await sqlStateOf(h.send(ids.cara, ride, 'Sorry')), 'VRM02');
      const [{ ended_at: endedAt }] = await h.owner('SELECT ended_at FROM public.ride_chats WHERE ride_id = $1', [ride]);
      assert.equal(s.delete_on.getTime(), endedAt.getTime() + 10 * DAY);
      // Seats stay active on a cancelled ride, so the people on it keep reading for 10 days.
      assert.deepEqual(await h.lines(ids.alice, ride), ['joined:Alice Iyer', 'joined:Amy Das']);
    });

    it('closes 30 days after departure without changing the ride; readable for 10 more days', async () => {
      const ride = await h.busyRide();
      await h.send(ids.alice, ride, 'Old ride');
      const setDeparture = (iso) => h.owner('UPDATE public.rides SET departure_time = $2 WHERE id = $1', [ride, iso]);

      await setDeparture(ago(30 * DAY - MINUTE));
      assert.equal((await h.summary(ids.alice, ride)).can_send, true, 'just before 30 days');
      await h.send(ids.alice, ride, 'Still open');

      const departure = ago(30 * DAY + MINUTE);
      await setDeparture(departure);
      const s = await h.summary(ids.alice, ride);
      assert.equal(s.can_read, true);
      assert.equal(s.can_send, false);
      assert.equal(s.close_reason, 'expired');
      assert.equal(s.closes_at.getTime(), new Date(departure).getTime() + 30 * DAY);
      assert.equal(s.delete_on.getTime(), new Date(departure).getTime() + 40 * DAY);
      assert.equal(await sqlStateOf(h.send(ids.alice, ride, 'Too late')), 'VRM02');
      assert.equal(await h.status(ride), 'open', 'the ride’s status doesn’t change');

      await setDeparture(ago(40 * DAY - MINUTE));
      assert.equal((await h.list(ids.alice, ride)).length, 4, 'just before the 10 days end');
      await setDeparture(ago(40 * DAY + MINUTE));
      assert.equal(await sqlStateOf(h.list(ids.alice, ride)), 'VRM01', 'just after: nobody reads, before any deletion');
      assert.equal(await sqlStateOf(h.list(ids.cara, ride)), 'VRM01');
      assert.equal((await h.summary(ids.cara, ride)).can_read, false);
      assert.equal(await sqlStateOf(h.markRead(ids.cara, ride, 1)), 'VRM01');
    });

    it('stops reading exactly 10 days after completion or cancellation', async () => {
      const ride = await h.busyRide();
      await h.cancelRide(ride);
      const setEnded = (ms) => h.owner('UPDATE public.ride_chats SET ended_at = $2 WHERE ride_id = $1', [ride, ago(ms)]);
      await setEnded(10 * DAY - MINUTE);
      assert.equal((await h.summary(ids.alice, ride)).can_read, true);
      await setEnded(10 * DAY + MINUTE);
      assert.equal((await h.summary(ids.alice, ride)).can_read, false);
      assert.equal(await sqlStateOf(h.list(ids.alice, ride)), 'VRM01');
    });

    it('reports expired when the ride ended after its 30-day close', async () => {
      const ride = await h.busyRide();
      const departure = ago(35 * DAY);
      await h.owner('UPDATE public.rides SET departure_time = $2 WHERE id = $1', [ride, departure]);
      await h.cancelRide(ride);
      const s = await h.summary(ids.alice, ride);
      assert.equal(s.close_reason, 'expired');
      assert.equal(s.delete_on.getTime(), Date.parse(departure) + 40 * DAY, 'the earlier close counts');
    });

    it('a cancelled ride keeps its first end time', async () => {
      const ride = await h.busyRide();
      await h.cancelRide(ride);
      const [{ ended_at: first }] = await h.owner('SELECT ended_at FROM public.ride_chats WHERE ride_id = $1', [ride]);
      await h.owner(`UPDATE public.rides SET status = 'open' WHERE id = $1`, [ride]);
      await h.owner(`UPDATE public.rides SET status = 'cancelled' WHERE id = $1`, [ride]);
      const [{ ended_at: second }] = await h.owner('SELECT ended_at FROM public.ride_chats WHERE ride_id = $1', [ride]);
      assert.equal(second.getTime(), first.getTime());
    });
  });
});
