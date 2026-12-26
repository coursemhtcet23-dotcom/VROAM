# Ride chat (VROAM-21)

Every ride has one group chat for its creator and accepted riders. It's for coordinating the
trip (where to meet, running late) and nothing else: no one-to-one or community chat, photos,
files, voice, calls, live location, reactions, typing indicators, read receipts or editing.

Database: changelog [`liquibase/changelog/018-ride-chat.sql`](../liquibase/changelog/018-ride-chat.sql)
(changesets 059–065). App: [`src/features/chat/`](../src/features/chat/) and
[`src/screens/rides/RideChatScreen.tsx`](../src/screens/rides/RideChatScreen.tsx). Decision
log [#24](DECISION_LOG.md).

## Who can read and send

| Person                                  | Read                                     | Send              |
| --------------------------------------- | ---------------------------------------- | ----------------- |
| Creator                                 | Yes, until 10 days after the chat closes | While it's open   |
| Accepted rider (active seat)            | Yes, the whole history, same window      | While it's open   |
| Rider who left or was removed           | No (access ends at once)                 | No                |
| Rider accepted again                    | Yes, the whole history again             | While it's open   |
| Requester, community member, anyone else | No                                      | No                |
| VROAM staff                             | Only the messages around a reported one, through Admin tools, audited | No |

Access is checked inside the database on every read and send (`ride_chat_can_read`). The app
hiding a button is not the check.

- **Open:** from ride creation until the ride is completed or cancelled, or 30 days after
  departure, whichever comes first.
- **Closed:** read-only. The screen says why (completed, cancelled, or expired).
- **Gone:** 10 days after it closed, nobody can open it and the daily job deletes its messages
  (see [Retention](#retention)). The "Ride chat" link disappears.

The chat adds system lines when a rider joins, leaves or is removed, while it's open. A
message never changes a payment, seat or ride.

## Sending

Only through `send_ride_message(ride, client_message_id, text)`. There are no direct table
writes, no editing and no sending as someone else. In one transaction it checks:

1. signed in; access to this ride's chat (`VRM01`);
2. a retry with the same `client_message_id` returns the stored message instead of a copy;
3. the chat is open (`VRM02`);
4. the account isn't suspended or blocked (`VRM06`);
5. the current chat terms are accepted (`VRM04`);
6. 1–1000 characters after trimming (`VRM03`);
7. at most **10 messages a minute and 300 a day** per person, across all rides (`VRM05`, with
   a hint saying which). A retry of a stored message isn't counted again.

Links are shown as plain text, never tappable. The composer warns not to share UPI PINs, OTPs or
passwords. Messages aren't stored on the phone; the screen keeps them in memory only.

## Live updates

Supabase Realtime, private channels only, one per user: `ride-chat-user:<user id>`. The database
lets a user receive only on their own channel (changeset 062), and signals are sent by database
triggers with `realtime.send`. A signal carries **no message text**, only the ride id and the
latest message number:

| Event     | When                                                   | The app then           |
| --------- | ------------------------------------------------------ | ---------------------- |
| `message` | A message or system line was added                     | Fetches newer messages |
| `access`  | You were accepted, left or were removed                | Re-checks access       |
| `closed`  | The ride was completed or cancelled                    | Shows the closed state |
| `refresh` | Staff hid a message                                    | Re-fetches what's shown |

Signals go only to people who can read the chat at that moment, so a removed rider gets
nothing further. The app joins the channel only while the chat screen is visible and the app is
in the foreground, and disconnects when it leaves the screen; after a reconnect it fetches
anything missed.

## Chat terms

Before someone's first message they see the chat rules and tap **Agree and send**. Their text is
kept and sent after they agree. The database records the version (`chat_terms_acceptances`,
current version `ride-chat-2026-12`, from `ride_chat_terms_version()`), and refuses sending
without it. Changing the rules means a new version in a new changeset, a matching
`CHAT_TERMS_VERSION`/`CHAT_RULES` change in the app and an update of
[TERMS_OF_USE.md](TERMS_OF_USE.md); everyone is asked again.

## Report, block and mute

Long-press someone else's message (or use the accessibility action) for **Report message**,
**Report <name>** and **Block <name>**. The options button in the chat bar has **Mute this
chat** and the list of people you've blocked, with **Unblock**.

- **Report** (`report_ride_chat`): a reason (harassment, hate, sexual content, spam or scam,
  private information, threats, something else) and optional details up to 500 characters.
  You can report a message in that ride or a person who has been a member of it, not yourself.
  A repeat of an open report returns the existing one. At most 20 reports a day. Reports go
  into the existing staff report queue.
- **Block** (`set_user_blocked`): you stop seeing that person's messages in every ride and get
  no chat pushes for them. It doesn't remove them from the ride (the screen says so and that
  you can leave the ride), and they aren't told. Unblock from the chat options.
- **Mute** (`set_ride_chat_muted`): no chat pushes for this ride; messages and the unread count
  still appear.

## Staff review

Admin tools → Reports shows **View chat messages** on reports linked to a ride. It opens
`admin_get_report_chat_context`: the reported message (or the person's latest message) with up
to five messages before and after. Each view writes `report_chat_viewed` to the audit log with
only the number of messages shown, never the text. **Hide message** asks for a reason, sets the
message hidden (`admin_hide_ride_message`), audits `report_message_hidden` with the message id,
and tells open chats to refresh. Hidden messages show "This message was hidden by VROAM staff."
to riders. Moderators and admins can both do this; suspending an account stays in the existing
admin tools.

## Push notifications

A message queues a chat push (no bell item) for everyone who can read the chat, except the
sender, anyone who muted the chat, anyone who blocked the sender and anyone viewing the chat
right now (the screen reports it every 30 seconds; it counts for 45). At most one push per
person per ride in 5 minutes, and Android replaces the previous one (tag `ride-chat-<ride id>`).
The push never contains message text:

- "Asha wrote in your ride to Andheri West" / "Open the ride chat to read it."
- "New messages in your ride to Andheri West" / "3 new messages. Open the ride chat to read them."

Recipients and wording are checked again when the dispatcher claims the push, so someone who
left, muted or blocked in between gets nothing. Tapping it opens the chat. See
[NOTIFICATIONS.md](NOTIFICATIONS.md).

## Retention

A daily job, `purge_ride_chats()`, run by pg_cron:

- **Messages are deleted 10 days after the chat closes**, along with read markers, mutes,
  viewing and push state for that chat.
- **Reported messages are kept** while the report is open or being reviewed, and until 30 days
  after it's resolved or dismissed. Only staff can see them after the first 10 days.
- Deleted accounts' message text is cleared (see below) unless it's in an open report.
- It never deletes rides, seats, fares, payments, reports or audit rows. It's safe to run
  again; each run records only counts in `ride_chat_purge_runs`.

Database backups can still hold deleted messages until those backups expire (Supabase's backup
retention for the plan).

## Account deletion

When an account is deleted ([ACCOUNT_DELETION.md](ACCOUNT_DELETION.md)), its message text is
cleared at once and the messages show **"Deleted user"** and "This message was removed." The
exception is a message in an open or under-review report, which is kept until the daily job
clears it after the report closes. The person's read markers, mutes, blocks (both ways) and
terms acceptances are deleted.

## Limits and the free plan

Per person: 10 messages a minute, 300 a day, 20 reports a day, 1000 characters a message, one
chat push per ride per 5 minutes. Connections exist only while a chat screen is open, and
signals are tiny, so normal use stays well inside the Supabase free plan's Realtime limits
(concurrent connections and monthly messages; see
[Supabase Realtime limits](https://supabase.com/docs/guides/realtime/limits)). If the project
ever hits a connection limit, the chat still works by pulling when the screen opens or is
refreshed; only instant updates pause.

Since VROAM-25 the same channel also carries the app's live updates (ride, community list and
notification signals, ids only), and it is open whenever the app is in the foreground rather
than only while a chat screen is open. The app keeps one channel for both. See
[NOTIFICATIONS.md](NOTIFICATIONS.md#live-updates-while-the-app-is-open-vroam-25) for the
signals and the free-plan estimate. A new message also shows an in-app banner without its
text when that chat isn't open and isn't muted.

## Error codes

App messages are in `src/features/chat/chatRepository.ts`.

| Code    | Meaning                                         | App shows (in short)                          |
| ------- | ----------------------------------------------- | --------------------------------------------- |
| `VRM01` | No access to this chat                          | Only the creator and accepted riders can use it |
| `VRM02` | Chat closed                                     | This chat is closed                           |
| `VRM03` | Empty or over 1000 characters                   | Write a message of up to 1,000 characters     |
| `VRM04` | Chat terms not accepted (or an old version)     | The rules again                               |
| `VRM05` | Too many messages or reports (hint: minute/day) | Wait a minute / try again tomorrow            |
| `VRM06` | Account suspended or blocked                    | Your account can't send messages right now    |
| `VRM07` | Can't block that person (yourself, unknown)     | This person can't be blocked                  |
| `VRM08` | Bad report (reason, details, message or person) | This can't be reported                        |
| `VRA01` | Not staff                                       | (admin tools)                                 |
| `VRA02` | Report not found or not from a ride chat        | This report has no chat messages        |
| `VRA03` | Reason missing                                  | Give a reason                           |

## Owner steps (not done by Claude)

Do these in order, after the PR is merged. Test on a non-production project first
([RELEASE.md](RELEASE.md#3-database-migrations)).

1. **Apply changelog 018** (changesets 059–065):
   `liquibase --defaults-file=liquibase/liquibase.properties --changelog-file=liquibase/db.changelog-master.yaml validate`,
   then `update-sql` to review, then `update`.
2. **Turn off public Realtime access:** Supabase dashboard → Realtime → Settings → switch off
   **Allow public access**, so only private channels can be joined.
3. **Check no other policy opens Realtime.** In the SQL editor:
   `SELECT policyname, cmd, roles, qual FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages';`
   Only `ride_chat_receive_own_signals` should be listed. Remove any other permissive policy
   unless you know why it's there.
4. **Schedule the daily deletion job.** pg_cron is already on for push (Database →
   Extensions). In the SQL editor:
   `SELECT cron.schedule('ride-chat-purge', '17 3 * * *', $$SELECT public.purge_ride_chats()$$);`
   (03:17 UTC daily). Check runs with
   `SELECT * FROM public.ride_chat_purge_runs ORDER BY ran_at DESC LIMIT 5;`.
5. **Redeploy the push function:** `supabase functions deploy push-dispatch` (it now sends chat
   pushes with a per-ride tag).
6. **Publish the policy changes** after review: the privacy policy and Data safety drafts below,
   and the chat terms in [TERMS_OF_USE.md](TERMS_OF_USE.md).
7. **Build** a new Android build with EAS (`eas build --platform android --profile preview`).

## Testing on real phones

Needs two or more Android phones with the new build, and three test accounts: A (creator), B
and C (riders). **None of these have been run yet.**

1. A creates a ride; B and C request; A accepts B only. A and B see **Ride chat** on the ride;
   C doesn't.
2. B opens the chat and types a message: the rules appear first; after **Agree and send** the
   message is sent. B's next message sends straight away.
3. With A's chat open, B sends: it appears on A's phone within a second or two, with no push.
4. A leaves the chat screen (or locks the phone); B sends three messages quickly: A gets one
   push, "B wrote in your ride to …" with no text, and tapping it opens the chat.
5. A mutes the chat (options → Mute this chat); B sends: no push for A, but the unread count goes up.
6. Send `https://example.com` and check it isn't tappable.
7. Send 11 messages within a minute: the 11th is refused with "wait a minute".
8. Turn on aeroplane mode on B, type a message, send, then turn it off and retry: one copy
   arrives.
9. A accepts C: C sees the whole history and a "joined" line. A removes C: C's open chat says
   they no longer have access, and C gets no further pushes.
10. B long-presses A's message → Report message → a reason → **Send report**. In Admin tools
    (staff account) → Reports → **View chat messages**: the message and its neighbours show;
    **Hide message** with a reason; B's and A's open chats show the hidden placeholder. The audit
    log shows both actions without message text.
11. B blocks A: A's messages disappear for B, B gets no pushes for A, and A is still in the ride.
    Unblock from the chat options.
12. A completes or cancels the ride: both chats become read-only.
13. Suspend B in Admin tools: B can read but not send.
14. Delete C's account (with nothing unsettled): C's messages show "Deleted user" and "This
    message was removed."

## Privacy policy and Data safety: draft changes for review

Not published. Update `site/privacy/` and the Play Console answers in
[RELEASE.md](RELEASE.md#data-safety-draft-answers-check-before-submitting) before a build with
ride chat is released.

**Privacy policy, proposed new paragraph** (under what we collect and why):

> **Ride chat.** Each ride has a group chat for its creator and accepted riders. We store the
> messages you send, who sent them and when, so the people in your ride can read them. Only the
> creator and riders currently accepted into the ride can read the chat. Messages aren't
> end-to-end encrypted; they are encrypted in transit and stored in Supabase (West EU). We don't
> put message text in push notifications or logs. Messages are deleted 10 days after the chat
> closes (when the ride is completed or cancelled, or 30 days after departure). If a message is
> reported, VROAM staff can read it and the messages around it to review the report, and it's
> kept until 30 days after the report is closed. We also record that you accepted the chat
> rules, and which people you've blocked or chats you've muted. When you delete your account,
> the text of your messages is removed at once, except messages in a report still being
> reviewed, which are removed when the review ends. Deleted messages can remain in database
> backups until those backups expire.

**Play Console Data safety, proposed changes:**

- *Messages → Other in-app messages*: **collected**, **not shared** (visible only to the other
  people in the ride, which is the user's own action), purpose **App functionality**,
  **optional** (nobody has to use the chat). Deleted 10 days after the chat closes; reported
  messages kept until 30 days after review.
- *App activity → Other user-generated content*: add chat reports (reason and optional
  details), **collected**, **not shared**, purpose **App functionality** and **Fraud prevention,
  security, and compliance**.
- *Data is encrypted in transit*: still yes. *Users can request deletion*: still yes.
- The app's user-generated content duties (Google Play UGC policy): terms accepted before
  posting, in-app reporting and blocking, and staff review are in place.

## Known limitations

- No message search, no pinned messages, no delete-for-everyone by the sender.
- Unread counts and pushes are per ride; the app icon has no badge.
- A report about a person who left the ride still shows their latest messages to staff only
  while those messages exist (10 days after close, or longer while reported).
- Staff can hide a message but not un-hide it in the app.
- Nobody but staff sees reported messages after the 10 days; the reporter's chat closes as usual.
