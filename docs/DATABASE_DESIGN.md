# VROAM Database and Architecture Design

**Status:** Proposed MVP design  
**Database:** PostgreSQL through Supabase  
**Scope:** Community-based ride sharing, join coordination, fare allocation, and direct settlement

This document is the working source of truth for the MVP data model. It is intentionally a relational design: ride, membership, fare, and settlement rules depend on relationships and transactional consistency. The design supports more communities and users without requiring a microservice architecture.

## Design principles

- Use Supabase Auth as the identity provider; `profiles.id` is the same UUID as `auth.users.id`.
- Keep private contact/payment data separate from fields that can be shown to other riders.
- Store each relationship once and use explicit join tables for many-to-many relationships.
- Preserve ride, fare, payment, and moderation history; avoid destructive cascades.
- Enforce critical invariants in PostgreSQL, not only in application code.
- Make fare calculations reproducible and preserve the inputs and version used.
- Use Supabase Row Level Security (RLS) as a required authorization layer, not an optional frontend feature.

## System architecture

For the MVP, use a single application with clear modules rather than splitting services prematurely. The client authenticates with Google through Supabase Auth. It reads and writes only data allowed by RLS; sensitive or multi-row workflows use trusted server-side code or database functions that run transactionally. PostgreSQL remains the source of truth. Notifications can be inserted in the same transaction as the event and delivered asynchronously.

```mermaid
flowchart LR
    Client[Web or mobile client] -->|Google OAuth| Auth[Supabase Auth]
    Client -->|Authenticated requests| RLS[Supabase API + Row Level Security]
    RLS --> DB[(PostgreSQL)]
    Client -->|Sensitive / multi-step operation| Functions[Trusted server function or Postgres RPC]
    Functions --> DB
    DB -->|Transactional event records| Notifications[Notification records]
    Notifications --> Worker[push-dispatch Edge Function, VROAM-16]
    Worker --> Push[Expo push service and FCM, Android]
    Functions -->|Creator's UPI ID for a payment QR or copy-and-pay| UPI[Rider's UPI app]
```

Never put a Supabase service-role key in the client. A privileged server function should validate the caller and requested action, and only then perform an operation that needs elevated access. In the app, Supabase sits behind VROAM's own interface (`src/platform/backend.ts`), and in the database every Supabase-only action is in a `platform_*` function, so a later move to another PostgreSQL stays possible (VROAM-26, [AWS_MIGRATION.md](AWS_MIGRATION.md)). The MVP can use Supabase-managed services; add independently deployed services only when measured load or operational needs justify them.

## Entity relationship diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : has
    PROFILES ||--o| USER_PRIVATE_DETAILS : has
    PROFILES ||--o| ADMIN_ROLES : authorized_as
    PROFILES ||--o{ COMMUNITY_MEMBERS : joins
    COMMUNITIES ||--o{ COMMUNITY_MEMBERS : includes
    PROFILES ||--o{ RIDES : creates
    RIDES ||--|{ RIDE_COMMUNITIES : visible_in
    COMMUNITIES ||--o{ RIDE_COMMUNITIES : exposes
    RIDES ||--o{ RIDE_REQUESTS : receives
    PROFILES ||--o{ RIDE_REQUESTS : submits
    RIDES ||--|{ RIDE_MEMBERS : contains
    PROFILES ||--o{ RIDE_MEMBERS : participates
    RIDES ||--o| RIDE_FARES : has_final_fare
    RIDE_FARES ||--|{ FARE_SHARES : allocates
    RIDE_MEMBERS ||--o{ FARE_SHARES : receives_share
    FARE_SHARES ||--o| PAYMENTS : settled_by
    PROFILES ||--o{ NOTIFICATIONS : receives
    RIDES ||--o{ RATINGS : relates_to
    PROFILES ||--o{ REPORTS : reports
    PROFILES ||--o{ ADMIN_ACTIONS : performs
```

`ride_communities` is essential: it records the communities selected by a creator and allows discovery to be restricted to active members of those communities. Community membership alone does not imply ride visibility.

## Tables and responsibilities

The proposed schema has 16 application tables (17 since changelog `004` added `community_membership_events`; changelog `005` adds columns to `rides`, not tables), plus Supabase's managed `auth.users` table. Ratings, reports, and admin actions can be deferred from the first ride-sharing release if those features are not in the MVP, but the model leaves room for them.

| Table | Responsibility and key fields |
| --- | --- |
| `profiles` | Public/minimal profile: `id` (FK to `auth.users.id`), `display_name`, `profile_photo_url`, `status`, `onboarding_completed_at` (set by `complete_my_onboarding()`, changelog 002), timestamps. Email is obtained from Auth where possible; avoid a second unsynchronized email source. |
| `live_viewing` | VROAM-25 (changelog 023): `user_id`, `kind` (`ride` or `feed`), `target_id`, `seen_at`. Which ride screen or community ride list a person has open, kept fresh by a heartbeat every minute through `set_live_viewing` and ignored after 2 minutes, so live-update signals reach only people looking. No client access (RLS on, grants revoked); deleted on account deletion. Signals are sent by triggers on `rides`, `ride_requests`, `ride_members`, `ride_fares`, `fare_shares`, `payments` and `notifications`, carry ids only, and go only to people who can see the ride at that moment ([NOTIFICATIONS.md](NOTIFICATIONS.md#live-updates-while-the-app-is-open-vroam-25)). |
| `user_private_details` | Restricted fields: `user_id`, `phone`, `phone_verified_at`, `upi_id`, `upi_verified_at`. A phone collected after Google sign-in is not verified unless a separate verification process exists. Backend checks (changelogs 002/003): E.164 phone, format-only UPI ID; clients cannot write `*_verified_at`, and changing a value clears its verification. Since VROAM-25 (changelog 022) both are required: `save_my_setup_details` saves the name, photo, phone and UPI ID together, `complete_my_onboarding` refuses without both (`P0002`/`VRK01`), `set_my_phone` changes the phone, a trigger refuses removing either once saved (`23514`/`VRK02`; account deletion clears both), and inserts into `rides` and `ride_requests` are refused for anyone without both (`VRK01`). The columns stay nullable for older accounts and deleted ones. |
| `admin_roles` | Trusted admin/moderator role assignment: `user_id`, role, grantor, timestamp. This is the authorization source; `admin_actions` is only the audit trail. |
| `communities` | Admin-created group: `id`, `name`, `type`, `description`, `access_type` (`open`/`restricted`), `status`, `created_by`, timestamps. |
| `community_members` | User/community association and membership state: `community_id`, `user_id`, `status` (`pending`, `active`, `rejected`, `left`, `removed`), `joined_at`, optional `left_at`. |
| `rides` | Ride facts: `id`, `creator_id`, origin/destination, `departure_time`, `seats_limit` (1–4, including creator), `ride_type`, `split_method`, `gender_preference`, `status`, timestamps, `started_at`, `completed_at`. `women_only` remains subject to a product decision and cannot be considered safely enforced until eligibility policy is defined. |
| `ride_communities` | Visibility association: `ride_id`, `community_id`. A ride is discoverable to an active member of at least one selected community. |
| `ride_requests` | Join request history: `ride_id`, `user_id`, requested origin/destination, `status`, request/response timestamps. |
| `ride_members` | Accepted participants, including the creator: `ride_id`, `user_id`, origin/destination, optional distance, `status`, joined/left timestamps. A database trigger inserts the creator as an active member when the ride is created. Keep cancelled/removed rows as history. |
| `ride_fares` | Authoritative final fare: `id`, unique `ride_id`, `actual_fare`, `split_method`, `calculation_version`, `created_by`, `calculated_at`. Treat the finalized record as immutable once settlement begins. |
| `fare_shares` | Immutable per-member allocation snapshot: `fare_id`, `ride_member_id`, `amount`, and calculation inputs such as `distance_km`/weight when applicable. Includes the creator's share; only non-creator shares create amounts payable to the creator. |
| `payments` | Settlement state for a non-creator share: unique `fare_share_id`, `payer_id`, `receiver_id` (creator), `method` (`upi`/`cash`), status (`pending`, `payer_reported`, `confirmed`, `disputed`, `cancelled`), optional reference, report/confirmation timestamps. This tracks settlement, not the fare calculation. |
| `notifications` | In-app notifications: recipient, event type, title/message, optional entity reference, `read_at`, `created_at`. |
| `push_devices` | (Changelog 015, VROAM-16.) One row per phone registered for Android push: `user_id`, Expo push `token` (unique), `platform` (`android`), `enabled` with `disabled_reason` (`user` or `not_registered`), timestamps. No client access; removed on sign-out and account deletion. |
| `push_deliveries` | (Changelog 015.) Short-lived push queue: one row per notification and phone (`status` queued/sending/sent, `attempts`, lease, Expo `ticket_id`, short error code). Rows are deleted once finished and after 24 hours at most. No client access. |
| `ratings` | Future/optional post-ride rating: ride, rater, rated user, score, optional review. |
| `ride_chats`, `ride_messages` | (Changelog 018, VROAM-21.) One group chat per ride (`ended_at`/`end_reason` when the ride ends) and its messages: `seq` per ride, `kind` (text or joined/left/removed line), sender, body (1–1000 characters; cleared after account deletion), `client_message_id` for retries, `hidden_at`/`hidden_by` when staff hide one. Deleted 10 days after the chat closes unless reported ([RIDE_CHAT.md](RIDE_CHAT.md)). |
| `ride_chat_reads`, `chat_terms_acceptances`, `ride_chat_mutes`, `user_blocks`, `ride_chat_viewing`, `ride_chat_push_state`, `ride_chat_purge_runs` | (Changelog 018.) Per-user read markers, accepted chat terms versions, mutes, blocks, viewing heartbeats, the 5-minute push window, and counts from each purge run. No client table access. |
| `reports` | Future/optional safety report: reporter, reported user, optional ride, reason, description, status and resolution timestamps. |
| `admin_actions` | Audit trail for moderation and administrative operations: admin, action, target, reason, metadata, timestamp. It is an audit table, not an authorization mechanism. |

### Why profiles and private details are separate

A rider may need a display name and photo to coordinate, but other riders should not automatically see their phone number or UPI ID. Keep those private fields in `user_private_details` and expose them only to the owner or to a specifically authorized server-side payment flow. The UPI application may display payee information during payment; VROAM should not promise that UPI identity is hidden from the payer's payment app.

## Ride and settlement lifecycle

```mermaid
stateDiagram-v2
    [*] --> open: Create ride and creator membership
    open --> open: Request accepted/rejected or participant cancels
    open --> locked: Capacity reached or creator starts early
    open --> cancelled: Creator cancels under allowed rules
    locked --> in_progress: Creator starts ride
    in_progress --> awaiting_settlement: Enter actual fare and create shares
    awaiting_settlement --> awaiting_settlement: Settlement pending or confirmed
    awaiting_settlement --> completed: Creator ends ride
    completed --> [*]
```

Use a small, documented state machine. A suggested ride status set is `open`, `locked`, `in_progress`, `awaiting_settlement`, `completed`, and `cancelled`. Define which actor may make each transition and whether it is allowed after departure. Do not treat accepting a request as starting a ride: accepted members occupy seats while the ride remains open.

On accepting a request, one transaction should verify the ride is open, verify the requester is eligible through a selected community, lock the ride row, check capacity, accept the request, add the member, and write notifications. On cancellation/removal, update membership history and release the seat atomically. Starting locks the ride and prevents new joins. Finalizing the fare creates the fare and all share rows in one transaction.

## Fare allocation and settlement rules

`ride_fares` records the final actual cab fare and the algorithm version. `fare_shares` records what each actual ride member owes as their portion of that fare. The shares must sum exactly to the final fare, including the creator's share. Because currency amounts have two decimal places, define a deterministic rounding rule that distributes any remainder (for example, in stable participant-ID order) and test it.

For distance splitting, preserve the distance/weight inputs used in the calculation. Define how invalid or missing distances are handled before enabling the method. Any future route-provider distance should include its source and version if it affects the calculation.

A payment is a separate settlement record for a participant's share payable to the creator; the creator does not pay themselves. Suggested statuses are `pending`, `payer_reported`, `confirmed`, `disputed`, and `cancelled`. For cash, the participant can report handing over cash and the creator confirms receipt. For UPI, opening or returning from a UPI app does not prove that the transfer cleared. Unless a payment provider supplies a trusted confirmation, label the status as self-reported until confirmed. Keep UPI retries/attempt history in a separate `payment_attempts` table only if the product later needs it.

For the MVP, create one final fare per ride and freeze the fare/share snapshot once a payment is reported or confirmed. If fare corrections are allowed, record an audited replacement or adjustment rather than silently overwriting historical allocations; implement a full adjustment ledger only when needed.

## Constraints, indexes, and transaction rules

Use UUID primary keys, `timestamptz` timestamps, `numeric(10,2)` for money (never floating point), and `CHECK` constraints or carefully managed PostgreSQL enums for controlled values. `CHECK` constraints are often simpler to evolve during early product development.

Recommended constraints and indexes:

- `community_members`: unique `(community_id, user_id)`; indexes `(community_id, status)` and `(user_id, status)`.
- `ride_communities`: unique `(ride_id, community_id)`; index `(community_id, ride_id)` for discovery.
- `rides`: check `seats_limit BETWEEN 1 AND 4`; check positive fare only where applicable; index `(status, departure_time)` for the ride feed and `(creator_id, created_at)` for creator history.
- `ride_requests`: index `(ride_id, status)`; partial unique index on `(ride_id, user_id) WHERE status = 'pending'` to prevent simultaneous pending duplicates while retaining request history.
- `ride_members`: partial unique index on `(ride_id, user_id) WHERE status = 'active'` so cancellation and later rejoining can retain history; index `(ride_id, status)` for capacity/member queries.
- `ride_fares`: unique `ride_id` for the one-final-fare MVP.
- `fare_shares`: unique `(fare_id, ride_member_id)`; check `amount >= 0`.
- `payments`: unique `fare_share_id`; indexes `(payer_id, status)`, `(receiver_id, status)`, and `fare_id` only if directly stored/queryable.
- `ratings`: unique `(ride_id, rater_id, rated_user_id)` and score check `BETWEEN 1 AND 5`.
- `notifications`: index `(user_id, read_at, created_at DESC)`.

Use composite foreign keys or a database function/trigger where necessary to guarantee a fare share references a member of the same ride as its fare. Foreign-key deletion behavior should preserve financial and audit records; prefer soft deletion/status changes for users and communities, and restrictive deletes for rides with history.

Multi-step operations—accept request, cancel/remove member, start ride, finalize fare, and confirm settlement—must be atomic. For seat allocation, lock the ride row (or use an equivalent serializable/conditional update strategy), count active members inside the same transaction, enforce the seat limit, and update request/member state together. Application-side count checks alone are not safe under concurrent requests.

## Supabase authorization and privacy

Enable RLS on every exposed table and test policies using real user sessions. Baseline policy intent:

- A signed-in user can read/update their own profile and private details; other users receive only explicitly approved profile fields.
- Community membership and admin operations are not writable by arbitrary clients.
- A ride is readable only if the viewer is an active member of a community in `ride_communities`, or is already an authorized participant/creator under the product rules.
- A user can create a request only for themselves, and the creator can respond only for their own ride.
- Ride membership changes are performed through a transaction-safe function that validates identity, community eligibility, status, and capacity.
- Fare shares and payment records are visible only to the relevant participant(s) and creator, according to product policy.
- Admin access is granted through trusted server-verified roles/claims or a protected admin-role table; `admin_actions` only records what an authorized admin did.

**Implemented so far (changelog 002):** `profiles` and `user_private_details` have owner-only `SELECT`/`INSERT`/`UPDATE` policies (`auth.uid()`), Supabase's default grants are revoked, and `authenticated` may write only `display_name`, `profile_photo_url`, `phone` and `upi_id`. Onboarding writes go through `upsert_my_profile`, `set_my_upi_id` (both `SECURITY INVOKER`, so RLS applies) and `complete_my_onboarding` (`SECURITY DEFINER`, caller's row only); `anon` cannot call them. Other users cannot yet read any profile fields; that will follow the open visibility decision below. All other tables remain closed to clients.

**Implemented in changelog 004 (Task 03):** signed-in users can read active `communities` (not `created_by`) and only their own `community_members` rows; `anon` can read neither, and no client role can insert, update or delete either table. `join_community`, `leave_community`, `list_communities` (keyset-paginated, with the caller’s status and an exact active-member count), `list_my_communities` and `is_active_community_member` are `SECURITY DEFINER` functions that act only for `auth.uid()`. Status changes are appended to `community_membership_events` (membership, from/to status, actor, time), so rejoining after leaving keeps the earlier period. Ride RLS in later tasks must use `is_active_community_member`, so pending/rejected/left/removed memberships never grant ride visibility.

**Implemented in changelog 005 (Task 05):** `rides` gains `meeting_point` (dedicated landmark, ≤120 characters) and `client_request_id` (unique per creator, for retry-safe posting). `create_ride` is the only write path for `rides`, `ride_communities` and `ride_members`: it uses `auth.uid()` as creator, validates fields and audience (only active communities the creator actively belongs to), and writes the ride and audience in one transaction, with the creator member added by the existing trigger. A deferred constraint trigger refuses to commit any ride without an audience row. Creators can read their own rides and audience; users can read their own `ride_members` rows; other users see nothing until discovery (Task 04), which must keep `meeting_point` to accepted riders only (Figma 14:21 copy). Seats count active `ride_members` (creator included); pending requests never reserve a seat.

**Implemented in changelog 006 (Task 04):** discovery reads go through two `SECURITY DEFINER` functions; table RLS is unchanged, so querying `rides` directly still returns only the caller’s own rides. `list_community_rides` returns open, future rides shared with one community whose caller is an active member (pending, rejected, left and removed memberships, and archived communities, see nothing), with keyset pagination by `(departure_time, id)` and filters (route label search, day window, ride type, minimum free seats) that only narrow the result. `get_ride` serves deep links and history: visible to the creator, accepted riders, or an active member of any audience community, and otherwise indistinguishable from a missing ride. It reports `availability` (open, full, departed, locked, cancelled, …) and `joinable`, so full and closed rides render as not joinable. Public fields only: the creator’s display name and photo (interim, see decision log #7), seats filled by active members, and only the audience communities the viewer belongs to; the meeting point is returned only to the creator and accepted riders. Rides with `gender_preference` other than `everyone` are never shown through community membership.

**Implemented in changelog 007 (Task 06):** join requests are written only through `SECURITY DEFINER` functions acting as `auth.uid()`. A requester must be an active member of an active audience community, not the creator, and the ride open, not departed and with a free seat; they give their own pickup/drop-off labels, and a pending request reserves nothing. The requester can withdraw only their own pending request (status `cancelled`, shown as “withdrawn”); only the creator can accept or decline. Acceptance locks the ride row, re-checks status, eligibility, existing membership and capacity (active `ride_members`, creator included), then updates the request, adds the rider with the requested route and writes a notification in one transaction, so concurrent last-seat acceptances admit exactly one rider. Submissions are idempotent per `client_request_id`; repeated decisions and withdrawals return the persisted state. RLS lets a requester read only their own requests and a creator read requests on their own rides; other applicants are never visible to a requester. History is kept: a new request after a withdrawal is a new row.

**Implemented in changelog 008 (Task 07):** ride status rules are `open` (taking requests), `locked` (every seat taken before start, `started_at` null), `in_progress` (started, `started_at` set), `awaiting_settlement`, `completed` (`completed_at` set) and `cancelled`. Every lifecycle change is one `SECURITY DEFINER` function acting as `auth.uid()` that locks the ride row first, re-checks the state, and writes the status/membership change and its notifications in one transaction: the acceptance that takes the last seat locks the ride; `start_ride` (creator) moves `open` or `locked` straight to `in_progress` with `started_at`, closing the remaining seats and pending requests; `leave_ride` (rider) and `remove_ride_member` (creator) are allowed only before start, set the seat `cancelled` or `removed` with `left_at`, release it and reopen a locked ride; `cancel_ride` (creator) is allowed only while `open` or `locked`, closes pending requests and notifies accepted riders and pending requesters. Nothing is allowed after start or from `cancelled`/`completed` except an idempotent repeat of the same action. Rows are never deleted: seats and requests change status, rider seats on a cancelled ride are kept, and `seats_limit` keeps the capacity the ride was posted with. A removed rider can't request the same ride again. The creator's lobby reads active members (display name, photo, route labels) through `list_ride_members`; a rider reads their own latest seat through `get_my_ride_membership`.

**Implemented in changelog 009 (Task 08):** the creator enters the actual fare, as integer paise, only while the ride is `in_progress`. `finalize_ride_fare` locks the ride row and, in one transaction, writes the single `ride_fares` row, one `fare_shares` snapshot per active member (the creator included), moves the ride to `awaiting_settlement` and notifies the other riders; a retry with the same amount writes nothing and a different amount is refused. Allocation `fare-v1` uses exact integer arithmetic: equal split weighs every participant 1; distance split weighs each by their recorded `distance_km` (`share = distance ÷ total distance × fare`) and is refused when any distance is missing or zero, because none is ever estimated. Each share is first floored to whole paise; the leftover paise (always fewer than the number of participants) go one each to the largest fractional remainders, ties broken by participant order (`joined_at`, then member id, so the creator first). Shares therefore sum exactly to the fare. Every input (version, method, fare, weight, total weight, floor, remainder, extra paisa) is kept in `fare_shares.calculation_input` with `distance_km`. Fare snapshots are insert-only: triggers refuse updates, deletes and truncation for every role, so a correction needs a later, audited adjustment design. Clients have no table privileges on either table; the creator previews and reads the split, and riders who travelled read it with every amount and distance but only the creator's and their own name. No payment rows are created yet (Task 09). The app shows shares and totals to the nearest rupee and each exact amount in its calculation line.

**Implemented in changelog 010 (Task 09):** settlement is one `payments` row per non-creator fare share, payable to the ride creator. Clients have no privileges on `payments` or the new append-only `payment_events` history (actor, from/to status, method, time); every change goes through `SECURITY DEFINER` functions acting as `auth.uid()`, and only while the ride is `awaiting_settlement`. A trigger enforces integrity for every role, including the database owner: the payer must be the share’s rider and the receiver the ride’s creator (never the creator’s own share), the share, payer and receiver can’t change, rows can’t be deleted or truncated, and only these transitions are allowed: new → `pending`/`payer_reported`; `pending` → `payer_reported`/`cancelled`; `payer_reported` → `confirmed`/`disputed`/`cancelled`; `disputed` → `payer_reported`/`confirmed`; `cancelled` → `pending`/`payer_reported`; `confirmed` is final. The rider calls `start_upi_payment` (returns the creator’s UPI ID, name, exact amount and note only to that rider, only if the stored ID passes the format check; nothing is confirmed and `upi_verified_at` is never set), `report_payment` (UPI or cash) and `cancel_payment` (withdraw their own report). Only the creator calls `confirm_payment` and `dispute_payment`. `get_my_payment` returns the rider’s own share and status (whether UPI is available, never the ID); `get_settlement` returns the creator’s dashboard with owed, reported, collected (creator-confirmed only), disputed and remaining totals. `complete_ride` (creator) ends the ride only when every rider payment is confirmed (interim rule, decision log #3/#14). Changes lock the ride row, so a confirmation, a withdrawal and ending the ride can’t interleave, and repeats are idempotent. Payment, report, confirmation, dispute and completion notifications are written for Task 10.

**Implemented in changelog 021 (VROAM-20):** `get_payment_qr(ride_id)` lets the ride's creator show a UPI payment QR on their own phone. Creator only (`VRR10` for anyone else), only while the ride is `awaiting_settlement` (`VRP02`), and only if the creator's stored UPI ID passes the format check (`VRP03`). It returns one row per rider whose payment is unpaid, `pending`, `cancelled` or `disputed`, in the fare split's order: the share id, the rider's name, the creator's own UPI ID and name, the rider's exact amount (`to_char`, two decimals, as `start_upi_payment`) and the fixed note `VROAM ride share`. It is `STABLE` and writes nothing: no payment row, payment event or notification. Riders never receive the creator's UPI ID from it.

**Implemented in changelog 025 (decision log #31):** rides paid for as people get off. Six tables (`meter_rides`, `meter_stops`, `meter_stop_people`, `meter_dues`, `meter_shares` and the append-only `meter_events`) hold the amount at each stop, who got on or off, what each person owes whoever pays the driver, and everyone's final share. They never write to `ride_fares`, `fare_shares` or `payments`, which always mean "owed to the ride's creator". Clients have no privileges on them; every read and write is a `SECURITY DEFINER` function acting as `auth.uid()` that locks the ride first. Triggers enforce due status changes, refuse deletes, refuse one total fare once someone has got off, and refuse completing a ride while anything is open. Error codes `VRX01`–`VRX10`. Tables, functions and rules: [METER_SPLIT_SPEC.md](METER_SPLIT_SPEC.md#7-technical-design).

**Implemented in changelog 011 (Task 10):** clients have no privileges on `notifications`; a signed-in user reads only their own through `list_my_notifications` (newest first, keyset by `(created_at, id)`, with the ride id resolved for links, or null when the linked ride or request no longer exists), counts unread with `count_my_unread_notifications`, and marks their own as read with `mark_notification_read` (repeating keeps the first read time; anyone else’s gives `VRN01`) or `mark_all_notifications_read`. Notifications are written by the workflow functions of changelogs 007–010 inside the transaction that makes the change, so a refused or rolled-back change leaves none, and those functions return early on a repeat, so retries add none. 011 adds `payment_due` through a trigger on `fare_shares`, in the fare finalization transaction, for each non-creator share. Messages carry display names, the ride’s own route and amounts, never phone numbers, UPI IDs or a requester’s pickup and drop-off. History is read from persisted rows: `list_my_rides(scope)` returns the caller’s rides as creator or rider (their latest seat), `active` or `past`, with their own share and payment status, or for the creator what riders owe and what was confirmed; `list_my_payment_history` returns every non-creator share the caller owes or is owed, with status; amounts use the same paise conversion as `get_settlement`. `count_my_completed_rides` counts completed rides they created or were still seated on.

**Implemented in changelog 012 (Task 11):** clients have no privileges on `admin_roles`, `admin_actions` or `reports`. Staff use `SECURITY DEFINER` functions that check `admin_roles` for `auth.uid()` on every call (moderator: membership requests, reports and the audit log; admin: also communities and account status), and only while the staff account itself is active; anyone else gets `VRA01`. Each mutation requires a reason and writes an `admin_actions` row (actor, action, target, reason, metadata, time) in the same transaction, so a failed change leaves no audit row; a trigger makes `admin_actions` append-only for every role. Approving a restricted membership request updates the membership, writes the membership event and notifies the requester in one transaction. Archive and suspension are status changes; nothing is deleted. Triggers on `community_members`, `ride_requests` and `ride_members` refuse new memberships, requests and seats for a suspended or blocked account (`VRU01` for the caller's own account, `VRU02` for the other person's) and lock the profiles they check, so a suspension and an acceptance running at the same time can't both succeed. Leaving, cancelling and settlement are not blocked. See [DECISION_LOG.md](DECISION_LOG.md) #16.

**Implemented in changelog 014 (VROAM-14):** a user deletes their own account at once with `delete_my_account`; there is no request queue or admin step ([ACCOUNT_DELETION.md](ACCOUNT_DELETION.md)). Deletion is refused for admin and moderator accounts and for anyone still involved in an unfinished ride or an unconfirmed payment, as payer or receiver. Otherwise, in one transaction, it anonymises the profile (“Deleted user”, no photo, `blocked`), clears phone and UPI ID, cancels pending seat requests, ends memberships, deletes the user's own notifications, writes one row in the append-only `account_deletions` table (no client privileges), and removes the Supabase Auth sign-in data (sessions, refresh tokens, Google identity, email and Google profile; the sign-in row is banned). Rides, ride members, fares, shares, payments and payment events are not touched, so every other rider's history and totals stay exact; the `ON DELETE RESTRICT` keys from history to `profiles` and from `profiles` to `auth.users` stay as they are, so the emptied `auth.users` row is kept. Triggers keep a deleted account anonymised and blocked for every role. The Supabase Auth step is untested on a real Supabase project. Names already written into other users' notification messages, admin reasons, report text and ride text (labels, meeting point, note, pickup and drop-off) are not rewritten; see [DECISION_LOG.md](DECISION_LOG.md) #18.

**Implemented in changelog 015 (VROAM-16):** Android push notifications copy each inbox notification to the recipient's registered phones ([NOTIFICATIONS.md](NOTIFICATIONS.md)). A trigger queues the push rows in the notification's own transaction; pg_net calls the `push-dispatch` Edge Function only after commit, authenticated with a dedicated Supabase secret key kept in Vault; the function sends through Expo (FCM) and records results through `service_role`-only functions. Users register, switch and remove only their own phone. Tokens and the queue are never readable by clients, queue rows are deleted when finished or after 24 hours, and a failure anywhere in push can't block or undo the action.

**Implemented in changelog 018 (VROAM-21):** one group chat per ride for the creator and active riders, read and written only through `SECURITY DEFINER` functions that check access, open state, account status, accepted terms and limits in one transaction; live-update signals on per-user private Realtime channels carrying no text; reports, blocks, mutes and audited staff review; text-free chat pushes through the existing push queue; and a daily purge ([RIDE_CHAT.md](RIDE_CHAT.md)). `reports` gains `message_id` and `from_ride_chat`; `push_deliveries.notification_id` becomes optional with a new `chat_ride_id`.

Do not rely on hiding UI elements for authorization. Never ship service-role credentials to a browser/mobile bundle. Minimize logging of phone numbers, UPI IDs, route details, and other personal data.

## Future growth without premature complexity

PostgreSQL is suitable for the expected MVP and can scale substantially with good query plans, indexes, connection pooling, and operational monitoring. Add capacity based on measurements, not anticipated scale:

- Latitude/longitude pairs now sit next to the route labels on `rides`, `ride_requests` and `ride_members` (VROAM-17, changelog 016; [MAP_LOCATIONS.md](MAP_LOCATIONS.md)). Labels stay required; pairs are complete and in range; exact coordinates are readable only by the creator and accepted riders (ride) or the requester and creator (request), through `get_ride_locations` and the existing own-row policies. Since VROAM-18 (changelog 017) `list_ride_rider_locations` also gives accepted riders each other's pickup pins (never drop-off coordinates) while the ride is open, locked or in_progress, only for pins with `share_notice_shown` (set by `request_to_join_with_shared_locations`, carried to the seat on acceptance); signed-in users read `ride_requests` through column privileges that exclude the coordinates and the flag. Since VROAM-22 (changelog 019) `cab_notice_shown` (same tables, same trigger-carried pattern, set only by `request_to_join_with_cab_notice` together with `share_notice_shown`) marks pins the creator may copy or open in a cab app; `get_ride_cab_locations` gives only the creator, while the ride is open, locked or in_progress, the ride's start and end and accepted riders' places, with coordinates only for pins with both flags. The new column is outside the `ride_requests` column grant. Since VROAM-23 (changelog 020) every new `rides` and `ride_requests` row must have all four coordinates, valid and in range: `BEFORE INSERT` triggers (`require_new_place_pins`) refuse anything else with `VRG01`, whatever function or direct insert made the row, and the pinned functions pass their pins to the insert through the transaction-local setting `vroam.new_place_pins`. The columns stay nullable, because rows from before 020 have none and account deletion clears them; `delete_account` clears pending requests' pins in the same update that cancels them (changeset 072). `popular_places` is read-only for users (`list_popular_places`), and `geo_usage_user` / `geo_usage_global` hold the address-search counters (no text or coordinates). Add PostGIS indexes only if radius search or route matching is ever approved.
- Add notification delivery/outbox or attempt tables when push/email delivery needs retries and observability.
- Add payment attempt/provider tables only if reliable external confirmation or retries become a supported feature.
- Add partitioning or read replicas only after data volume and query metrics demonstrate a need.
- Keep activity-specific models separate if tennis/turf/bowling evolve into bookings or events; the community membership model can still be reused.
- Revisit service boundaries only when team ownership, traffic, or reliability requirements justify separate services.

## Open decisions before implementation

- Which profile fields are required at first login, and is phone verification deferred? *(Interim in Task 02: display name required; phone optional, Indian mobile only, unverified. Since VROAM-25 the phone number and UPI ID are both required, format-checked only, see [DECISION_LOG.md](DECISION_LOG.md) #28.)*
- What is the approved distance-based split formula, input source, and rounding policy? *(Task 08: the formula `distance ÷ total distance × fare` and the paise rounding above are implemented, but no input source exists: nothing records `distance_km` and maps are out of the MVP, so distance split stays blocked. See [DECISION_LOG.md](DECISION_LOG.md) #5 and #13.)*
- What exact evidence changes UPI payment from payer-reported to confirmed?
- Can creators cancel after accepting participants or after ride start? *(Task 07: yes after accepting, only while `open` or `locked`; never after start. See [DECISION_LOG.md](DECISION_LOG.md) #12.)*
- Which profile fields are visible to community members, requesters, and accepted participants?
- What is the admin-role source of truth and how are admin actions audited? *(Task 11: `admin_roles`, granted only by the operator with SQL; every admin change is written to the append-only `admin_actions` log with a reason. See [DECISION_LOG.md](DECISION_LOG.md) #16.)*

Resolve these decisions before finalizing migrations and RLS policies; they affect both user experience and data access rules.


## Liquibase implementation

The schema is managed by the versioned Liquibase changelog in [`liquibase/`](../liquibase/README.md). The initial migration creates the tables and constraints described here, inserts the ride creator into `ride_members`, and enables RLS with no permissive policies (fail-closed). Changelog `002` adds owner-only access to profiles and private details for sign-in/onboarding, `003` corrects the UPI format constraint, `004` adds community discovery and membership, `005` adds transactional ride creation, `006` ride discovery, `007` join requests, `008` the ride lobby and lifecycle, `009` fare entry and allocation, `010` settlement, `011` notifications and history, `012` admin and community operations, `013` release hardening, and `014` instant account self-deletion. Other application access remains unavailable until reviewed RLS policies and transaction-safe ride/fare operations are added through later migrations.
