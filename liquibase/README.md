# Liquibase database migrations

VROAM uses Liquibase formatted SQL migrations against the Supabase PostgreSQL database. The committed changelog defines the proposed MVP relational schema from [`docs/DATABASE_DESIGN.md`](../docs/DATABASE_DESIGN.md). Each forward migration must include an explicit rollback section. Never edit a migration that has already been applied to a shared database; add a new changeset instead.

## What's included

- `db.changelog-master.yaml` — ordered changelog entry point.
- `changelog/001-initial-schema.sql` — initial profiles, private details, communities, memberships, rides, requests, ride members, fares, fare shares, payments, notifications, and future ratings/reports/admin audit tables, with keys, checks, indexes, update timestamp triggers, and RLS enabled. The creator is automatically inserted as an active ride member by a database trigger. Changesets `001`–`005`; deployed and immutable.
- `changelog/002-auth-onboarding.sql` — Task 02 sign-in/onboarding (changesets `006`–`010`): `profiles.onboarding_completed_at`; `NOT VALID` checks for display-name length, UPI ID format and E.164 phone; a trigger that trims private inputs and clears `*_verified_at` when the value changes; owner-only RLS policies and column-limited grants on `profiles`/`user_private_details` (Supabase default grants revoked); and the `upsert_my_profile`, `set_my_upi_id` and `complete_my_onboarding` functions for signed-in users only.
- `changelog/003-fix-upi-format-check.sql` — changeset `011`: replaces the UPI format constraint, because PostgreSQL rejects the `{2,256}` repetition bound used in `006` (limit 255). Same rule, expressed with `+` and a `length(split_part(...)) BETWEEN 2 AND 256` check.
- `changelog/004-communities-membership.sql` — Task 03 communities and membership (changesets `012`–`015`): the append-only `community_membership_events` history table (no client access); a partial `(name, id)` index on active communities for keyset pagination; read-only RLS (signed-in users read active communities without `created_by`, and only their own membership rows; Supabase default grants revoked, no client write privileges); and the `join_community`, `leave_community`, `list_communities`, `list_my_communities` and `is_active_community_member` functions (`SECURITY DEFINER`, caller only, `anon` cannot call them).
- `changelog/005-ride-creation.sql` — Task 05 ride creation (changesets `016`–`020`): `rides.meeting_point` (dedicated landmark field) and `rides.client_request_id` (idempotency key, unique per creator), length checks for route labels/meeting point/note; a deferred constraint trigger that refuses to commit a ride without at least one `ride_communities` row; read-only RLS (creators read their own rides and audience, users read their own `ride_members` rows; default grants revoked, no client writes); and `create_ride`/`get_my_ride` (`SECURITY DEFINER`, caller is always the creator, `anon` cannot call them).
- `changelog/006-ride-discovery.sql` — Task 04 Home and ride discovery (changesets `021`–`022`): a partial index on open rides by `(departure_time, id)`, and `list_community_rides`/`get_ride` (`SECURITY DEFINER`, `anon` cannot call them). Table RLS is unchanged.
- `changelog/007-join-requests.sql` — Task 06 join requests (changesets `023`–`025`): `ride_requests.client_request_id` (idempotency key, unique per requester) and label length checks; read-only RLS on `ride_requests` (own requests; requests on own rides; default grants revoked); and `request_to_join`, `withdraw_join_request`, `respond_to_join_request`, `list_ride_requests`, `get_my_join_request` (`SECURITY DEFINER`, `anon` cannot call them).
- `tests/` — changelog tests run with `npm run test:db` (see below).
- `.github/workflows/liquibase.yml` — pull-request migration validation against disposable PostgreSQL, including apply → rollback → re-apply; manual deployment/rollback workflow for the Supabase database.
- `liquibase.properties.example` — local connection settings template. Copy to `liquibase.properties`, fill in your project values, and keep it untracked.

The changesets reference Supabase's existing `auth.users` table, the `anon`/`authenticated` API roles and `auth.uid()`. They intentionally do not create or alter Supabase-managed Auth schemas or objects.

## Credentials and Supabase connection

1. Create your Supabase project and open **Project Settings → Database → Connection string**.
2. Use a direct database connection or the **session pooler** connection for Liquibase DDL. Avoid transaction-pooler mode for schema migrations. Require TLS (`sslmode=require`).
3. Copy `liquibase.properties.example` to `liquibase/liquibase.properties`; replace host, username, and password locally. The populated file is git-ignored.
4. For GitHub deployment, create the GitHub Actions environment named `supabase-production`, add required reviewers/protection rules, then add these environment secrets:
   - `SUPABASE_DB_URL` — JDBC URL such as `jdbc:postgresql://<host>:5432/postgres?sslmode=require` (not the Supabase API URL).
   - `SUPABASE_DB_USERNAME` — database user for migrations.
   - `SUPABASE_DB_PASSWORD` — database password.

Do not put the database password, service-role key, or any secret in source control, Figma, the client application, or workflow YAML. Rotate any credential that is accidentally exposed.

## Local commands

Install Liquibase and its PostgreSQL JDBC driver, then run from the repository root:

```sh
liquibase --defaults-file=liquibase/liquibase.properties --changelog-file=liquibase/db.changelog-master.yaml validate
liquibase --defaults-file=liquibase/liquibase.properties --changelog-file=liquibase/db.changelog-master.yaml update-sql
liquibase --defaults-file=liquibase/liquibase.properties --changelog-file=liquibase/db.changelog-master.yaml update
```

Review generated SQL before applying it to a shared database. Roll back the most recently applied changeset with:

```sh
liquibase --defaults-file=liquibase/liquibase.properties --changelog-file=liquibase/db.changelog-master.yaml rollback-count 1
```

Use a larger count to reverse that many most-recent changesets. `rollback-count 1` reverses only the last changeset; rolling back all twenty changesets (or the five initial ones) removes the schema objects and **does not preserve application data**. Only do a full rollback on an empty/test database or after an approved backup and rollback plan. Prefer forward-fix changesets for production corrections.

## GitHub Actions behavior

- **Pull request:** Starts a temporary PostgreSQL instance, creates a CI-only stub of the Supabase objects the changelog uses (`auth.users`, the `anon` and `authenticated` roles, `auth.uid()`, and Supabase's default grants on public tables), validates the changelog, applies all twenty changesets, rolls them all back (`rollback-count 20`), and applies them again. When adding changesets, raise that count to the new total. It does not need production credentials and never connects to Supabase.
- **Manual dispatch:** Choose `update` or `rollback`, then provide `rollback_count` (defaults to `1`). For rollback, the workflow reverses that many **most recently applied** changesets. The count must be a positive whole number and cannot exceed the number of changesets currently applied. The job targets the protected `supabase-production` GitHub environment and uses its three database secrets. Require a human reviewer for that environment before enabling it for a live project.

A successful schema migration is not the same as an app-ready database. The initial migration enables RLS on every application table and adds **no permissive policies**, so client access fails closed until reviewed RLS policies and trusted workflow functions are added in later migrations. Changelog `002` adds owner-only access to `profiles` and `user_private_details`; changelog `004` adds read-only access to active communities and the caller’s own memberships, with membership writes only through the `004` functions; changelog `005` lets creators read their own rides and posts rides only through `create_ride`; changelog `006` adds community-scoped ride discovery through `list_community_rides`/`get_ride` only; changelog `007` lets requesters read their own requests and creators read requests on their own rides, with every request write going through the `007` functions. All other tables remain closed to clients. Do not expose a service-role key to the client to work around this. Also, the migration creates the schema and constraints; transaction-safe workflows for accepting requests, locking seats, and finalizing fares must be implemented and tested before production use.

## Schema implementation notes

- `profiles.id` references Supabase `auth.users.id`.
- Phone and UPI details are separated into `user_private_details`; verification timestamps remain null until real verification exists. Clients have no privilege to write them, and changing the phone or UPI ID clears them (changelog `002`).
- The UPI check is format-only ([`docs/UPI_VALIDATION.md`](../docs/UPI_VALIDATION.md)); it never verifies the account. PostgreSQL regex repetition bounds max out at 255, so write length limits with `length()`.
- `ride_communities` stores ride visibility; community membership alone does not grant ride visibility. Ride policies (later tasks) must call `public.is_active_community_member(community_id)`, which is true only for the caller’s **active** membership in an **active** community; pending, rejected, left and removed never count.
- Membership rules (changelog `004`): open → `active` immediately, restricted → `pending` for admin review (Task 11). Joining is idempotent; a `rejected` user cannot re-request and a `removed` user cannot rejoin themselves; only `active` can be left; a `left` user rejoins by updating their existing `(community_id, user_id)` row, and every status change is appended to `community_membership_events`. Function errors use SQLSTATEs `VRC01` (community unavailable), `VRC02` (rejected), `VRC03` (removed) and `VRC04` (not active, cannot leave).
- Ride creation (changelog `005`): `create_ride` validates every field (route labels 1–120 characters and different, departure in the future and within 30 days, 1–4 seats, cab/auto/bike, equal split only, meeting point ≤120 and note ≤500 characters) and an audience of 1–20 distinct active communities the caller actively belongs to (membership rows locked `FOR SHARE`), then inserts the ride and its audience in one transaction; the existing creator trigger adds the creator’s `ride_members` row in the same transaction. A repeated `client_request_id` returns the ride already created (checked before validation), so retries never duplicate. `gender_preference` stays `everyone` (Women Only is not offered) and `distance` split is refused until approved. Errors use SQLSTATEs `VRR01` route, `VRR02` departure, `VRR03` seats, `VRR04` audience, `VRR05` split, `VRR06` ride type, `VRR07` meeting point/note, `VRR10` ride not found. Ride discovery (Task 04) must not expose `meeting_point` to users who are not accepted riders.
- Ride discovery (changelog `006`): `list_community_rides(community, search, departure_from, departure_before, ride_type, min_seats, after_departure, after_id, limit)` returns open, future, non–Women Only rides shared with one community, only when the caller is an active member of that active community (otherwise `VRR11`). Rows are ordered by `(departure_time, id)` with a keyset cursor and a page size clamped to 1–50. Search is a case-insensitive substring match on origin/destination labels with LIKE wildcards escaped; the day window, ride type and minimum free seats only narrow the result. Columns: route labels, departure, seats, type, split, seats filled by active `ride_members` (creator included; pending requests never count), creator display name and photo, `is_creator`, and the audience communities the caller belongs to (all of them for the creator); never meeting point, note, phone, UPI, requests or member rows. `get_ride(ride)` returns one ride to its creator, accepted riders (active or completed `ride_members`) or an active member of one of its audience communities, otherwise `VRR10` exactly as for a missing ride; it adds status, note, `viewer_role`, `availability` (`open`, `full`, `departed` or the non-open status) and `joinable`, and the meeting point only for the creator and accepted riders. Invalid filters or a half cursor raise `VRR12`.
- Join requests (changelog `007`): `request_to_join(key, ride, pickup, drop-off)` requires a profile, an active membership of one of the ride’s active audience communities (otherwise `VRR10`, like a missing ride), not being the creator (`VRQ02`), an open ride that hasn’t departed (`VRQ03`), a free seat (`VRQ06`), no earlier declined request (`VRQ05`) and labels of 1–120 characters that differ (`VRQ01`). It returns the persisted request for a repeated key, the existing pending request, or the accepted seat instead of creating a duplicate (the existing one-pending-per-user index also catches concurrent calls). A pending request reserves nothing. `withdraw_join_request` cancels only the caller’s own pending request (`VRQ10` otherwise; `VRQ08` once decided; repeating returns `cancelled`). `respond_to_join_request(request, accept)` is creator-only (`VRQ10` otherwise) and, for acceptance, locks the ride row `FOR UPDATE`, re-checks the ride is open and not departed (`VRQ03`), the requester is still an active member of an active audience community (`VRQ09`) and not already a rider (`VRQ04`), counts active `ride_members` (creator included) against `seats_limit` (`VRQ06`, request stays pending), then marks the request accepted, inserts the rider with the requested route and a notification row, all in one transaction. Repeating the same decision returns the persisted state; a different decision raises `VRQ08`; a withdrawn request raises `VRQ07`. Notifications are written for received, withdrawn, accepted and declined requests (no client access yet; Task 10). No payment rows are created.
- Ride capacity is 1–4 total people including the creator. A partial unique index prevents duplicate active memberships; cross-row seat limits require a transaction-safe workflow and cannot be guaranteed by a simple `CHECK` constraint.
- A database trigger inserts the creator into `ride_members` atomically when a ride is created. Capacity enforcement for concurrent join acceptances still requires a transaction-safe workflow.
- `fare_shares` stores the immutable allocation (including creator's share); `payments` stores settlement separately for non-creator reimbursements. The schema prevents payer/receiver self-payment but the payment creation function must also verify payer and receiver against the fare share and ride creator.
- Controlled values use `CHECK` constraints to keep early schema evolution straightforward.
- Ratings, reports, and admin audit tables are included for the planned product model; their UI/permissions can remain out of MVP until approved.

## Testing changelogs locally (no Docker)

`npm run test:db` runs `liquibase/tests/*.dbtest.mjs` with Node’s test runner against [PGlite](https://pglite.dev): real PostgreSQL compiled to WebAssembly, in memory, discarded after the run. The harness creates the same Supabase stub as the GitHub check, applies every changeset listed in `db.changelog-master.yaml`, and runs their `--rollback` statements in reverse. The tests cover the apply → rollback → re-apply round trip and, for changelog `004`, RLS for `anon` and signed-in users, open/restricted joins, idempotency, leave/rejoin history, rejected/removed states, active-membership checks, and keyset pagination over 500+ communities; for changelog `005`, posting atomicity and rollback on invalid audiences, the creator-member trigger, retries, field and seat boundaries, timezone-qualified departures, no audience leakage, and pending requests not taking seats; for changelog `006`, two communities with overlapping memberships, cross-community and manipulated-id denial (feed and `get_ride`), pending/left/archived memberships, public-columns-only rows, meeting point only for creator/accepted riders, seat counts, full/locked/cancelled/departed/Women Only rides, filters that never widen visibility, and stable keyset pagination with tied departure times; for changelog `007`, RLS with separate requesters and the creator, self-join, non-member and pending-member requests, label validation, idempotent submission, withdrawal and re-request, rejection and the no-repeat rule, acceptance with the requester’s route, eligibility and ride-status re-checks, retries without duplicate members or notifications, and the full-ride outcome.

`npm run test:db:pg` adds what PGlite (one connection) cannot test: it creates a throwaway PostgreSQL cluster with the locally installed binaries (`initdb`/`pg_ctl`/`psql` on `PATH`, or `PG_BIN`) in the OS temp directory on a free localhost port, applies every changeset, rolls all of them back and re-applies them on a real server, then runs concurrent `psql` sessions: a second acceptance waits for the ride lock and finds the ride full; five rounds of five simultaneous acceptances for one remaining seat give it to exactly one; four acceptances for two seats admit exactly two; and four simultaneous requests from one user leave one pending request. The cluster is stopped and deleted afterwards; no Docker and no existing server is used. It is skipped when the binaries are missing.

PGlite is not the Liquibase CLI and runs a newer PostgreSQL than Supabase, so the GitHub check (real Liquibase against PostgreSQL 16) remains the authoritative migration validation before deployment.

## Creating communities

Communities are created by the platform admin; there is no client path to create them and no seed data is committed. Until the admin tools in Task 11 exist, insert real communities in the Supabase SQL editor (the admin must already have a profile):

```sql
INSERT INTO public.communities (name, type, description, access_type, created_by)
VALUES ('<community name>', '<college|batch|locality|transit|airport|activity|company|other>',
        '<optional description>', '<open|restricted>', '<admin profile id>');
```

Approving or rejecting `pending` requests is Task 11; until then they stay pending.

## Adding future changesets

Add a new uniquely identified formatted-SQL file under `changelog/`, add its include to `db.changelog-master.yaml`, and include an explicit reverse `--rollback` for every change. Test both forward apply and rollback on a disposable PostgreSQL database via the PR workflow. Never reuse a changeset ID or edit applied changesets.
