# Notifications and push (VROAM-16)

How VROAM tells people about changes to their rides: the **in-app inbox** (the bell on Home,
Task 10) and **Android push notifications** (VROAM-16). The inbox is the source of truth;
push is a copy of each inbox item sent to the user's phones. If push is off, blocked or
broken, nothing is lost: every update is still under the bell.

- Decisions: [DECISION_LOG.md](DECISION_LOG.md) #15 (inbox) and #20 (push).
- Database: changelog `liquibase/changelog/015-push-notifications.sql` (changesets 046–048).
- Edge Function: `supabase/functions/push-dispatch/` (logic in `dispatch.ts`, tested with Jest).
- App: `src/features/push/`, Home card `src/screens/main/PushPromptCard.tsx`, Profile →
  Push notifications `src/screens/main/PushNotificationsScreen.tsx`.

## What a push contains

The push has **the same title and message as the inbox item**, including exact amounts
(for example “You owe ₹150.00…”). It also carries three ids so the app can open the right
screen: the notification id, its type and, for ride notifications, the ride id.

A push never contains phone numbers, UPI IDs or other people's pickup and drop-off details.
Inbox messages never include those either, and the push copies the inbox text only.

| Notification type                                   | Who gets it          | Tapping it opens   |
| --------------------------------------------------- | -------------------- | ------------------ |
| `join_request_received`, `join_request_withdrawn`   | Ride creator         | Ride requests      |
| `join_request_accepted`, `_rejected`, `_closed`     | Requester            | Your request       |
| `ride_member_removed`, `ride_cancelled`             | Rider                | Your request       |
| `ride_member_left`                                  | Ride creator         | Ride lobby         |
| `ride_started`, `ride_completed`                    | Ride members         | Ride details       |
| `fare_finalized`                                    | Riders               | Fare split         |
| `payment_due`, `payment_confirmed`, `payment_disputed` | Rider             | Your payment       |
| `payment_reported`                                  | Ride creator         | Settlement         |
| `meter_due`, `meter_confirmed`, `meter_disputed`    | Person who owes      | Ride in progress   |
| `meter_got_off`, `meter_reported`, `meter_answered` | Person paying the driver | Ride in progress |
| `meter_collector`, `meter_asked`                    | New or proposed person paying the driver | Ride in progress |
| `meter_corrected`                                   | People whose amount changed | Ride in progress |
| `membership_approved`, `membership_rejected`        | Requester            | My communities     |
| `ride_chat` (VROAM-21, no inbox item)               | Ride chat readers    | Ride chat          |

The `meter_*` types belong to rides paid for as people get off
([METER_SPLIT_SPEC.md](METER_SPLIT_SPEC.md)). Nobody is notified about their own action.

**Ride chat pushes (VROAM-21)** are the one exception to “a push copies an inbox item”: they
have **no inbox (bell) item**, so `notification_id` is empty, and they **never contain message
text**. The wording is “<Name> wrote in your ride to <destination>” / “Open the ride chat to read
it.”, or for several messages “New messages in your ride to <destination>” / “N new messages.
Open the ride chat to read them.” At most one per person per ride every 5 minutes, and each
carries the Android tag `ride-chat-<ride id>` so a newer one replaces the older one on the phone.
The sender, anyone who muted the chat, anyone who blocked the sender and anyone viewing the chat
get none; this is checked again when the dispatcher claims the push. Details:
[RIDE_CHAT.md](RIDE_CHAT.md#push-notifications).

## How a push is sent

```mermaid
flowchart TD
    A[User action in the app<br/>e.g. accept a seat request] --> B[Database function makes the change<br/>and writes the inbox notification<br/>in ONE transaction]
    B --> C[Trigger: one queue row in push_deliveries<br/>per switched-on phone of the recipient]
    C --> D{Transaction commits?}
    D -- No: refused or rolled back --> X[Nothing is queued or sent]
    D -- Yes --> E[pg_net calls the push-dispatch Edge Function<br/>only AFTER commit, with the push_dispatch secret key]
    E --> F{Key correct?}
    F -- No --> R[401, nothing happens]
    F -- Yes --> G[Function claims queued rows<br/>locked: two runs never take the same row]
    G --> H[Send to Expo push service<br/>up to 100 per request]
    H --> I[Expo hands it to Firebase Cloud Messaging]
    I --> J[Android shows the push:<br/>VROAM icon, sound, banner]
    H --> K{Expo's answer}
    K -- Ticket ok --> L[Row marked sent; receipt checked<br/>15 minutes later by the every-minute sweep]
    K -- Busy: 429 / 5xx / rate limit --> M[Back in the queue with backoff<br/>30 s, 1, 2, 4 min; at most 5 attempts]
    K -- No answer: network error or timeout --> N[Row deleted, not resent<br/>it may already have been delivered]
    K -- DeviceNotRegistered --> O[Phone switched off for push<br/>until the app registers it again]
    K -- Other error --> P[Row deleted]
    L --> Q{Receipt}
    Q -- Delivered or failed --> S[Row deleted]
    Q -- DeviceNotRegistered --> O
    Q -- Not ready yet --> L
```

Key points:

- **After commit only.** pg_net doesn't start HTTP requests until the transaction commits, so
  a refused or rolled-back action never sends a push.
- **Push can't break an action.** The queue insert is a plain row in the same transaction. The
  request to the Edge Function is fire-and-forget: if pg_net, Vault, the function or Expo is
  missing or down, the action still succeeds and the notification is still in the inbox.
- **At most one push per phone.** Each notification gets at most one queue row per phone
  (unique key). A row whose result is unknown is dropped rather than retried, so a push is
  never shown twice.
- **Every minute** pg_cron asks the function to sweep: retry due rows, check receipts and
  tidy the queue. New pushes don't wait for the sweep.

## What is stored, and for how long

| Data                         | Where                                | How long                                                                                    |
| ---------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------- |
| Inbox notification           | `notifications`                      | As before (Task 10); cleared when the account is deleted                                    |
| Phone registration (`push_devices`): Expo push token, platform, on/off | Supabase (West EU) | Until sign-out on that phone, account deletion, or the user's 11th newest phone replaces it. A token Expo reports as unregistered is kept switched off until the app registers it again |
| Chat push window (`ride_chat_push_state`), viewing heartbeat (`ride_chat_viewing`) | Supabase | Until the chat's messages are deleted (10 days after it closes) or the account is deleted |
| Queue row (`push_deliveries`): which notification (or ride chat), which phone, status, attempts, Expo ticket id, short error code | Supabase | **Deleted as soon as it's finished** (delivered, or failed for good), and in any case **after 24 hours** |
| HTTP call log from pg_net    | `net._http_response` (Supabase)      | 6 hours (pg_net default). Holds only the function's status and run counts, never tokens or text |
| Push receipts                | Expo                                 | 24 hours (Expo)                                                                             |
| The push itself              | Expo and Google FCM, then the phone  | Under Expo's and Google's terms                                                             |

No client can read `push_devices` or `push_deliveries`; see [Security](#security).

## What the user sees in the app

```mermaid
flowchart TD
    A[Signs in and finishes setup] --> B[Home shows a one-time card:<br/>Get ride updates on this phone]
    B -- Not now --> C[Card hidden for good on this phone.<br/>Push can be turned on later in Profile]
    B -- Turn on --> D[Android permission prompt<br/>Android 13+]
    D -- Allow --> E[Phone registered for this user.<br/>Pushes arrive]
    D -- Don't allow --> F[App works normally.<br/>Profile shows a link to phone settings]
    E --> G[Profile → Push notifications<br/>switch: on/off for this phone only]
```

- **No prompt on first launch or during setup.** The card on Home explains the benefit first;
  Android's own prompt appears only after **Turn on**. Either answer hides the card on this
  phone. On Android 12 and older, Android allows notifications by default and has no prompt,
  so there is no card: the phone is registered at sign-in and the user can switch push off in
  Profile.
- **Profile → Push notifications** (Android only): a switch for this phone. If Android blocks
  VROAM's notifications, the switch is disabled and **Open phone settings** is shown. The
  screen says that every update still appears under the bell.
- **While the app is open**, Android shows no system banner and plays no sound; VROAM shows
  its own **in-app banner** instead and the bell count updates
  ([live updates](#live-updates-while-the-app-is-open-vroam-25)).
- **Tapping a push** opens the same screen as the inbox item, whether the app was open, in the
  background or closed. The app marks it read (which also checks it belongs to the signed-in
  user), then opens the screen. That screen reloads the ride and applies its normal access
  checks, so a ride the user can no longer see shows its “not available” state.
  - If no one is signed in, the sign-in screen says “Sign in to see this update”, and the push
    opens after sign-in (and setup, if needed).
  - If someone else signs in, a push meant for the previous account isn't opened.
- **Sign-out** removes this phone from the account first (best effort, at most 3 seconds, so
  sign-out works offline). If sign-out then fails, the phone is registered again.
- **Another user signs in on the same phone:** the phone moves to the new user; only they get
  pushes on it, and any queued pushes for the previous user on that phone are dropped.
- **Several phones:** each phone the user signs in on gets its own push (up to 10 most recent).
- **Deleted account:** deletion removes all of the user's phones and queued pushes in the same
  transaction; a deleted account can't register a phone again.
- The channel is **Ride updates** (high importance, sound, banner). Users can also change it in
  Android's settings for VROAM.

## Live updates while the app is open (VROAM-25)

Decision log #29. Before VROAM-25 a push was hidden while the app was open and ride screens
loaded only when opened. Now, while the app is in the foreground:

- **In-app banner** for each new notification and each new ride chat message, below the
  status bar over the current screen. A notification banner shows the notification's title
  and text (loaded through the inbox function, so a push meant for another account that used
  this phone shows nothing); a chat banner says only **"New message in your ride chat"** and
  "Your ride to <destination>", never the message text, and is not shown for a muted chat.
  Tapping opens the same screen as the push or inbox item (marking a notification read);
  **Dismiss** closes it; it goes by itself after 8 seconds and is announced to screen readers.
  No banner is shown for the ride whose screen is open (that screen updates instead) or for
  the chat being viewed. A push and a live signal for the same notification, or the same chat
  message, show one banner. It works with push turned off.
- **Screens update by themselves:** ride details, lobby, requests, fare split, payment,
  settlement, payment QR, the bell count, the inbox, the Rides tab and a community's ride
  list reload when what they show changes, and again after a reconnect or a return from the
  background. Signals arriving within 0.4 s cause one reload. A live reload keeps typed text,
  scroll position and open sheets, keeps rides or notifications already loaded further down a
  list in place, and keeps the last good data if it fails (offline). Without a connection,
  screens load when opened, as before.

**How it works** (changelog 023, [liquibase/README.md](../liquibase/README.md)):

- One private Supabase Realtime channel per person, the one the ride chat uses
  (`ride-chat-user:<user id>`, policy `ride_chat_receive_own_signals`). The app keeps one
  channel for chat and live updates, opens it only while the app is in the foreground and
  signed in, and closes it in the background and on sign-out.
- Database triggers send signals with `realtime.send`. They say only what changed: `notification
  {id}`, `ride {rideId}` and `feed {communityId}` (plus the chat's existing `message {rideId,
  seq}`). No names, phone numbers, UPI IDs, amounts, places, coordinates or message text. The app
  then loads the data through the usual functions, which check access again.
- A `ride` signal goes to the ride's creator, riders with an active seat, people with a
  pending request and anyone with the ride's screen open, each only if they can still see the
  ride (the `get_ride` rule). A `feed` signal goes to active members of the ride's communities
  who have that community's list open. Recipients are worked out when the change is saved, so
  a person removed from a ride or a community gets no further signals for it (their own
  notification tells them, and their open screen reloads on it). Each ride and community is
  signalled at most once per transaction.
- Open ride screens and community lists send a heartbeat (`set_live_viewing`) every minute;
  the database ignores it after 2 minutes, refuses it for a ride or community the person can't
  see, and deletes the rows on account deletion. `live_viewing` stores only who has which
  ride or community list open, never content.

**Supabase free plan** (checked on Supabase's [Realtime limits](https://supabase.com/docs/guides/realtime/limits)
and [pricing](https://supabase.com/pricing) pages, 27 December 2026; the page shows no date of its own):
200 peak concurrent connections, 2 million messages a month, 100 messages a second, 100
channels per connection, 256 KB per message. Each signal counts once when sent plus once per
receiving connection. VROAM uses one connection and one channel per person with the app open.

| Expected use (pilot) | Estimate |
| --- | --- |
| People with the app open at the same time | 10–40 at peaks |
| Rides a day | about 50 |
| Ride signals per ride (requests, decisions, start, fare, payments), each to 3–5 people plus viewers | about 25 × 5 = 125 messages |
| Community list signals a day (new rides and seat changes) to 10–30 viewers | about 150 × 20 = 3,000 messages |
| Notification and chat signals a day | about 1,500 messages |
| **Total a month** | **about 0.5–0.7 million messages** (limit 2 million) |

The tighter limit is **200 people with the app open at the same time**. If the project reaches
a limit, Realtime refuses new connections or messages; the app then behaves as before VROAM-25
(screens load when opened, pushes still arrive). Upgrading the plan is an owner decision.

## Security

- **The Edge Function accepts only the database.** It requires the project secret API key
  named `push_dispatch` on the `apikey` header (`withSupabase({ auth: 'secret:push_dispatch' })`);
  any other call gets 401 before any work. The key is kept in Supabase Vault and sent only by
  `public.request_push_dispatch`. The function is deployed with `verify_jwt = false` because
  the caller sends a secret key, not a user JWT.
- **The dispatcher functions** (`claim_push_deliveries`, `record_push_tickets`,
  `claim_push_receipts`, `record_push_receipts`) can be called only by Supabase's
  `service_role`, which only the Edge Function has. Signed-in users and anonymous callers
  can't call them.
- **Users manage only their own phone** through `register_my_push_device`,
  `set_my_push_enabled` and `unregister_my_push_device`. Another user's phone is never
  changed (only re-registering the same token moves it, which needs the token from that phone).
- **No client can read tokens or the queue.** Both tables have RLS on and no table privileges
  for `anon` or `authenticated`; the database tests check this.
- **No secrets in the app or repository.** `google-services.json` is git-ignored and given to
  EAS builds as a secret file variable. The FCM service account key is uploaded to Expo, not
  stored here. The Supabase secret key and the optional `EXPO_ACCESS_TOKEN` live only in
  Supabase (Vault and Edge Function secrets). Nothing logs device tokens, titles or messages.

## Failure handling

| What goes wrong                                       | What happens                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| The action is refused or rolled back                  | No queue row, no request, no push                                            |
| pg_net or Vault missing (e.g. plain PostgreSQL), or the secrets aren't set | Rows are queued but nothing is sent; they expire after 24 hours. Actions unaffected |
| Edge Function down or deploying                       | The every-minute sweep sends due rows when it's back (within 24 hours)       |
| Expo busy (429, 5xx, `MessageRateExceeded`)            | Retried with backoff, at most 5 attempts in total                             |
| No answer from Expo (network error, timeout)           | Dropped, not resent (it may have been delivered)                              |
| A run stops halfway (crash, timeout)                   | Its rows are released after 2 minutes and dropped, not resent                 |
| `DeviceNotRegistered` (app uninstalled, data cleared)  | Phone switched off for push and its queue dropped                             |
| `InvalidCredentials`, `MismatchSenderId`               | Dropped. Check the FCM key in Expo (owner setup step 3)                       |
| User switched push off                                 | Queued pushes for that phone are dropped; new ones aren't queued              |

## Owner setup

Do these in order. Don't paste keys into chat, files or commits; each step says where the
secret goes.

1. **Firebase project.** In the [Firebase console](https://console.firebase.google.com/),
   create a project (or use an existing one) and add an **Android app** with package name
   `com.vroam.app`. Download `google-services.json`.
2. **Give the file to EAS (not git).** From the project folder:
   `eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment preview --environment production`.
   For a local development build you may instead keep the file in the project root; it's
   git-ignored. `app.config.js` uses whichever is present.
3. **FCM key for Expo.** In Firebase: Project settings → Service accounts → **Generate new
   private key** (a JSON file). Then run `eas credentials` → Android → production →
   **Google Service Account** → **Manage your Google Service Account Key for Push
   Notifications (FCM V1)** → **Set up a Google Service Account Key for Push Notifications
   (FCM V1)** → **Upload a new service account key**, and choose that file. (Or upload it on
   expo.dev → your project → Credentials → Android.) Delete the downloaded JSON afterwards.
4. **Supabase secret key.** Supabase dashboard → Project Settings → API Keys → Secret keys →
   create a key named **`push_dispatch`**. Keep the dashboard open for step 7.
5. **Apply migrations** (changelog 015, changesets 046–048) the usual way, after testing on a
   non-production project ([RELEASE.md](RELEASE.md#3-database-migrations)).
6. **Deploy the function** with the Supabase CLI: `supabase login`, `supabase link --project-ref <PROJECT_REF>`,
   then `supabase functions deploy push-dispatch` (it reads `supabase/config.toml`, which turns
   off the JWT check for this function only).
7. **Connect the database.** Turn on the **pg_net** and **pg_cron** extensions (Database →
   Extensions), then run `liquibase/operator/push-dispatch-setup.sql` in the SQL editor,
   replacing its two placeholders there (the key from step 4).
8. **Optional:** if you turn on Expo's “enhanced push security” (expo.dev → project →
   Credentials → Access token), create an Expo access token and set it as a function
   secret: `supabase secrets set EXPO_ACCESS_TOKEN=…` (type it in your terminal only).
9. **Build** a new Android build with EAS (push needs a build that includes the Firebase
   config; Expo Go can't receive push on Android).

## Real-device test steps

Push can't be tested in Expo Go or with Jest. These tests need two Android phones (or one phone
and an emulator with Google Play), a build from step 9, and two test accounts (A creates rides,
B requests seats). **None of these have been run yet.**

1. Fresh install, sign in as B, finish setup. Expect no Android prompt until Home shows the
   card. Tap **Turn on** → Allow. Profile → Push notifications shows the switch on.
2. As A, create a ride. As B, request a seat. A's phone (if A also turned push on) gets
   “… asked to join …” with sound and a banner. The text matches A's inbox exactly.
3. A accepts with B's app **in the background**: B gets the push; tap it → Your request opens;
   the bell count drops by one.
4. Force-close B's app. A starts the ride. Tap the push → the app opens on Ride details.
5. With B's app **open on Home**: A completes the ride and enters the fare. No banner on B;
   the bell count goes up. The `payment_due` push text (seen in the tray if the app is
   closed) shows the exact amount, the same as the inbox.
6. B taps **Not now** on a fresh install / second phone: no prompt; Profile switch can turn it on.
7. B denies the Android prompt (or later blocks VROAM in Android settings): the app works;
   Profile shows **Open phone settings**, which opens VROAM's settings.
8. Profile switch **off** on B: no pushes arrive on that phone; the inbox still fills. Switch
   **on**: pushes resume.
9. B signs out; A triggers a notification for B: no push on that phone. Sign in as a third
   account C on the same phone: only C's notifications arrive there.
10. B signed in on two phones: both get each push. Sign out on one: only the other gets them.
11. Tap an old push after signing out: the sign-in screen says “Sign in to see this update”;
    signing in as B opens it; signing in as C doesn't.
12. A removes B from a ride, then B taps an older push about that ride: the screen shows its
    “not available” or removed state, not stale details.
13. B deletes their account (with nothing open): no further pushes reach B's phone.
14. Uninstall the app on one phone, trigger a notification, wait about 15–20 minutes: that
    phone is switched off for push (in SQL: `SELECT enabled, disabled_reason FROM push_devices`).
15. Call the function URL from a terminal without the key (`curl -X POST https://<PROJECT_REF>.supabase.co/functions/v1/push-dispatch`)
    and with the publishable key: both return 401.

### Live updates (VROAM-25), two phones

Pending: not run. Phone A is a ride's creator, phone B a community member, both with the new
build, signed in and with the app open.

1. B opens the community list; A posts a ride. B's list shows it within a few seconds.
2. B opens the ride and requests a seat. A's Home shows a banner ("… wants to join"), with
   push on and again with push off in Profile. Tapping it opens Requests. With A already on
   Requests, the request appears without a banner.
3. A accepts. B's ride screen changes to the accepted state by itself; B gets one banner (not
   two, with push on). B's typed text elsewhere and open sheets stay as they were.
4. A removes B. B's open ride screen updates; B gets no further updates for that ride.
5. A starts the ride and enters the fare; B's payment screen updates. B reports paying; A's
   settlement updates. A confirms; B's payment updates.
6. B sends a chat message while A is on Home: A sees "New message in your ride chat" without
   the text. A opens the chat: no banner for the next message. A mutes the chat: no banner.
7. Turn on airplane mode on B, make a change on A, turn it off: B's open screen catches up.
   Put B in the background, make a change, return: B's screen catches up.
8. Large text and TalkBack: the banner is read out, can be opened and dismissed, and doesn't
   cover the status bar or clip its text on a small phone.

## Known limitations

- **Android only.** iOS push needs Apple credentials and testing; the database accepts only
  `android` for now, and the app doesn't register on iOS.
- **Signing out offline**, or a session that simply expires, can leave the phone registered
  to the old account until someone signs in on it (it then moves to that person) or Expo
  reports it as unregistered. Sign-out waits at most 3 seconds for the server.
- **A push whose result is unknown is dropped**, so in rare network failures a user may get
  no push for an update (it's still in the inbox).
- **Pushes are sent for 24 hours at most.** After a longer outage, queued pushes are dropped;
  the inbox still has them.
- The badge count on the app icon isn't set; the bell count on Home is the unread count.
- No iOS push, marketing messages, email or SMS. Ride chat pushes (VROAM-21) have no inbox item.
- **Live updates** (VROAM-25) need the app in the foreground and a connection; a signal lost
  during a brief disconnect is covered by the reload after reconnecting. A notification older
  than the inbox's first page gets no banner. Banners show one at a time (the newest replaces
  the one showing).

## Privacy policy and Data safety: draft changes for review

Not published. The privacy policy (`site/privacy/`) and the Play Console answers in
[RELEASE.md](RELEASE.md#data-safety-draft-answers-check-before-submitting) should be updated
before a build with push is released.

**Privacy policy, proposed new paragraph** (under what we collect and why):

> **Push notifications.** If you turn on push notifications, we store a push token for each
> phone you use VROAM on, so we can send ride updates to it. The token identifies the app on
> that phone, not you or your phone number. We send each update through Expo's push service
> and Google Firebase Cloud Messaging, which deliver it to your phone; the notification shows
> the same text as the update in the app (for example who asked to join your ride, or the
> amount you owe), and never your phone number or UPI ID. We keep a record of each push for
> at most 24 hours to retry it and confirm delivery, then delete it. We delete your push token
> when you sign out on that phone or delete your account. You can turn push notifications off
> in Profile → Push notifications or in your phone's settings at any time.

Also add **Expo (push delivery)** and **Google Firebase Cloud Messaging (push delivery)** to
the list of service providers, and note that the push token is stored in Supabase (West EU).

**Live updates (VROAM-25), proposed addition** (under how the app works):

> **Live updates.** While VROAM is open, it keeps a private connection to our database
> provider (Supabase) so screens update and new notifications appear at once. Messages on
> this connection contain only internal ids, never your messages, contact details, amounts or
> places. While you have a ride or a community's ride list open, we note that for up to 2
> minutes so we know to update it; we delete this when you close it, after 2 minutes, or when
> you delete your account.

The Data safety answers don't change for live updates: the screen-open note is short-lived
operational data, not collected for analytics, and it is not shared. Owner to confirm.

**Play Console Data safety, proposed changes:**

- *Device or other IDs*: **collected** (the push token), **not shared** (sending through Expo
  and FCM is a service provider processing it on VROAM's behalf), purpose **App
  functionality**, **not optional** for push but push itself is optional; deleted on sign-out
  or account deletion.
- *Data is encrypted in transit*: still yes. *Users can request deletion*: still yes.
- *App activity / other actions*: unchanged.
- In the content/permissions section, the app now requests **POST_NOTIFICATIONS** (Android 13+).
