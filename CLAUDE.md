# Claude Code instructions for VROAM

These instructions apply to all work in this repository. Follow them together with the task-specific request and existing project conventions. If instructions conflict, preserve security and data integrity, and explain the conflict rather than silently choosing a risky behavior.

## Start every task with repository context

- Inspect the current branch, working tree, relevant source files, tests, and existing patterns before editing. Preserve unrelated work and avoid overwriting user changes.
- Read applicable product context: [`README.md`](README.md), [`docs/USER_FLOWS.md`](docs/USER_FLOWS.md), [`docs/DATABASE_DESIGN.md`](docs/DATABASE_DESIGN.md), [`docs/UPI_VALIDATION.md`](docs/UPI_VALIDATION.md), [`liquibase/README.md`](liquibase/README.md), and relevant files in [`task/`](task/README.md). Read only what is relevant, but resolve conflicts against these references before inventing behavior.
- Use relevant linked Figma frames as visual and interaction references for UI work. Treat product and technical documentation as the source for behavior and security rules.
- Keep changes focused on the request. Do not implement future tasks or add unrelated features.

## Product and stack constraints

- Product: VROAM community ride-sharing and fare-splitting MVP; initial community is NMIMS.
- Client baseline: Expo + React Native + TypeScript. Reuse the repository's existing framework, package manager, architecture, and UI conventions; do not create a second app or introduce a backend framework/microservices without explicit approval.
- Backend: Supabase Auth and PostgreSQL. Database changes are managed with Liquibase. A later move to AWS must stay possible: see [Keep the backend portable](#keep-the-backend-portable).
- Currency: INR. A ride has at most four people total, including the creator.
- Map location picking exists (VROAM-17 and VROAM-18, [`docs/MAP_LOCATIONS.md`](docs/MAP_LOCATIONS.md)): MapLibre with OpenFreeMap tiles, Geoapify address search only through the `geo-search` Edge Function (key in the Supabase secret `GEOAPIFY_API_KEY`, never in the app or repo), foreground location only on tap. Since VROAM-23 (changelog 020) every new ride and seat request must have both places pinned on the map; the database refuses missing, partial or invalid pins on every path, the coordinate columns stay nullable (old rows, account deletion), and coordinates are never made from typed names or the map's default centre. Exact coordinates are restricted in the database (ride pins: creator and accepted riders; a requester's pickup and drop-off pins: that requester and the creator; an accepted rider's pickup pin: also the other accepted riders, never their drop-off coordinates; other people's pins only while the ride is open, locked or in_progress, and only for pins set with the in-app sharing notice; direct `ride_requests` reads exclude coordinates). Never log search text or coordinates. There is no route matching, route line, travel time, live tracking or nearby-ride search. Do not invent route distances and never derive fare distances from pins. Distance-based fare splitting must not guess or fabricate distance inputs; use the approved product decision or block that path clearly.
- Cab booking help exists (VROAM-22, [`docs/MAP_LOCATIONS.md`](docs/MAP_LOCATIONS.md#booking-a-cab-vroam-22)): the ride's creator, while the ride is open, locked or in_progress, can open Uber with one pickup and up to 7 stops in the order the creator arranges, the last being the final drop-off (one **Open in Uber** button since VROAM-25; with no stops in between it sends just the pickup and drop-off) (decision log #27; the list starts in joining order, VROAM never suggests or optimises an order, and only places with an exact pin the creator may share go in) (`uber://?action=setPickup`, behind the `CabProvider` interface; Uber only, Android only) or copy one exact location (`lat, lng`, 6 decimals, marked sensitive on Android) or place name at a time. Places come only from `get_ride_cab_locations` (creator only, accepted riders only, rider coordinates only for pins set with the notice that mentions cab apps, `cab_notice_shown`). Links and copied text carry only places, never names, phone numbers, UPI IDs, notes or ride ids; never log links or coordinates. Copying on the creator's tap is the only exception to not saving other people's coordinates on the device. VROAM never books or pays for the cab, never assumes a cab was booked, and adds no fare estimates, driver tracking, suggested or optimised stop order, routes, distances, other cab apps or iOS without approval. Changing what the pin notice promises needs a new flag and changeset, not just new wording.
- Ride chat exists (VROAM-21, [`docs/RIDE_CHAT.md`](docs/RIDE_CHAT.md)): one group chat per ride for the creator and riders with an active seat; no one-to-one or community chat, photos, files, voice, calls, live location, reactions, typing indicators, read receipts or editing. Read and send only through the database functions, which check access in the same transaction. Live updates use per-user private Realtime channels whose signals carry no message text; since VROAM-25 the same channel carries id-only ride, community list and notification signals for in-app banners and self-updating screens ([`docs/NOTIFICATIONS.md`](docs/NOTIFICATIONS.md#live-updates-while-the-app-is-open-vroam-25)). Never put message text in logs, pushes or audit records, and never store messages on the device. A message never changes a payment, seat or ride. Changing the chat rules needs a new terms version (database, app and [`docs/TERMS_OF_USE.md`](docs/TERMS_OF_USE.md)).
- VROAM does not hold money. UPI is an external handoff; app return, screenshots, and client callbacks are not authoritative payment confirmation. Follow the payer-reported/creator-confirmed/disputed model in the product docs.
- Pay when you get off exists ([`docs/METER_SPLIT_SPEC.md`](docs/METER_SPLIT_SPEC.md), decision log #31, changelog 025): a started ride whose creator didn't open Uber from VROAM is paid for stop by stop, to whoever is paying the driver; rides opened in Uber and other fixed fares keep one total, split equally. Amounts are typed from the meter, never estimated from pins, places or time. These rides live only in the `meter_*` tables and never write to `ride_fares`, `fare_shares` or `payments`. Only the person owed can confirm money, only the two people involved see an open amount, and a ride can't complete while anything is open. Never change `rides.creator_id` when the person paying the driver changes, and give them no extra access to pins. Creating and starting a ride must ask nothing about splitting. Reminders and blocking late payers are phase 2.
- UPI format checking is input validation only, not account existence, ownership, receive-capability, or payment verification. Follow [`docs/UPI_VALIDATION.md`](docs/UPI_VALIDATION.md); never set `upi_verified_at` from a format check.
- Do not silently decide unresolved product policy (including Women Only eligibility, phone verification, or ending a ride with unpaid/disputed balances). Keep unresolved behavior gated and document it.

## Figma fidelity and responsive UI

- Figma frame dimensions are the **reference viewport for visual matching**, not fixed dimensions to force onto every device. Match the selected frame at its reference size, then adapt it for supported phone sizes.
- Do not scale the entire UI by a single screen-width/height ratio. Use React Native layout primitives (`flex`, constraints, measured content, and deliberate fixed sizes for controls where appropriate); keep typography readable and avoid distorted spacing or touch targets.
- Respect platform safe areas, status/navigation bars, keyboard insets, and notches. Long forms and content must remain reachable through scrolling; avoid clipped or overlapping content on short screens.
- Preserve the Figma's hierarchy, colors, typography, spacing, component states, and interaction intent. Reuse design tokens/components rather than duplicating slightly different values.
- Compare screens at the Figma reference viewport and at least one meaningfully smaller and one larger supported phone viewport when practical. Check loading, empty, error, disabled, and validation states, not only the happy path.
- Do not invent screens or behavior when the frame/spec is ambiguous. Follow the documented flow and report unresolved design questions.
- Use accessible labels, sufficient contrast, sensible dynamic text behavior, and comfortable touch targets without compromising the reference design.

## Engineering practices

- Prefer small, cohesive, typed modules and reuse existing helpers/components. Keep presentation, state, and data access appropriately separated using established project patterns.
- Preserve TypeScript strictness. Avoid `any`, unsafe casts, duplicated business rules, unexplained magic values, and unnecessary abstractions.
- Validate user input at the authoritative boundary (backend/database for protected data and invariants); client validation is for UX, not security.
- Handle errors explicitly with useful user-facing recovery and appropriate diagnostics. Do not swallow errors, use broad silent catches, show success-shaped fallbacks, or log private data.
- Add focused tests for new behavior and edge cases. Run the smallest relevant formatter, lint, type-check, and test commands; run broader checks when the change affects shared behavior.
- Avoid adding dependencies unless needed. Follow the repository's dependency-management process and use versions compatible with its Expo/React Native SDK.
- Keep documentation and task prompts consistent whenever behavior, contracts, configuration, or decisions change.

## Supabase, privacy, and database safety

- Treat Row Level Security (RLS) as mandatory for all exposed tables. Test permissions as the actual user roles involved; hidden UI controls are not authorization.
- Never place Supabase service-role credentials, database passwords, OAuth client secrets, or real credentials in the client, source, logs, examples, or commits. Use ignored local files or protected environment secrets; commit placeholders only.
- Keep phone numbers and UPI IDs in restricted private storage. Do not expose them in feeds/general profile responses or routine logs, analytics, crash reports, or screenshots.
- Critical multi-row operations (ride creation/audience, request acceptance/capacity, lifecycle transitions, fare finalization, settlement) must be enforced transactionally in trusted database/server code, not by client-side checks alone. Make retryable operations idempotent.
- Use exact money arithmetic (integer minor units or PostgreSQL `numeric`), deterministic paise rounding, and allocations that sum exactly to the fare. Preserve calculation inputs/version for auditability.
- The initial schema in `liquibase/changelog/001-initial-schema.sql` is already deployed and immutable. Never edit it to alter deployed behavior. Add a new uniquely identified Liquibase changeset for schema/policy changes and include an explicit rollback. Test migration changes against disposable PostgreSQL; production fixes should generally be forward migrations.
- Preserve ride, payment, and audit history. Prefer status transitions over destructive deletes or cascading financial-history removal.

## Keep the backend portable

VROAM stays on Supabase, but a move to AWS must stay small (VROAM-26, [`docs/AWS_MIGRATION.md`](docs/AWS_MIGRATION.md)).

- Import the Supabase SDK only in `src/platform/supabase/`. Everything else uses the interface in `src/platform/backend.ts` and gets the backend from `src/platform`. Lint enforces this; don't switch the rule off. Extend the interface in VROAM's own terms, never with Supabase types.
- Keep business rules and access checks in standard PostgreSQL functions and policies, managed by Liquibase. Use `auth.uid()` for the caller and nothing else from Supabase's schemas.
- Anything only Supabase offers (Realtime, Vault, `pg_net`, Auth tables) goes in a `public.platform_*` function that no client role can call. `liquibase/tests/platform.dbtest.mjs` checks this.
- Don't start using a new Supabase-only feature (for example Storage, queues or database webhooks) without the owner's approval, an interface, and its AWS replacement noted in `docs/AWS_MIGRATION.md`.
- Keep Edge Function logic in `handler.ts` and plain modules; `index.ts` only connects it to Supabase.
- When a change affects a move (a new secret, job, server function, extension or table outside `public`), update `docs/AWS_MIGRATION.md`, `liquibase/compat/standard-postgres.sql` and `liquibase/migrate/` in the same pull request.
- Don't build AWS code or add AWS packages before the owner approves a move.

## Environments

- Preview and production are separate Supabase projects with separate data, keys and builds. Never copy data or keys between them.
- Every database change runs on preview first, through the Liquibase workflow, and is tested with a preview build before production.
- Production has installed apps: a database or Edge Function change must keep the released app versions working. Don't rename or remove a function, input or result they use.

## Jira, branches, commits, and pull requests

- Every change made for a tracked task must use its real Jira issue key. Do not invent a key; ask for it or locate it from the supplied Jira issue/link.
- For a Jira-backed feature, create/use a branch named exactly `feature/<JIRA-ID>` (for example `feature/VROAM-2`) with no extra suffix. Use a suitable prefix such as `bugfix/` only for an issue explicitly classified as a bug; retain the Jira key in the branch name. Never push task changes directly to `main`.
- Include the Jira key and a concise, specific description of the work in every commit message (for example, `VROAM-2: Set up Expo app foundation`). Commit messages must say what changed; do not use vague messages such as `updates` or `fix`.
- Open a pull request from the task branch to `main`. The PR title must include the Jira key and describe the change; the PR body must link the Jira issue and summarize implementation, verification, and known limitations. Do not create a PR with a generic title alone.
- Do not merge a PR, force-push, or start/modify a sprint unless the user explicitly asks. Keep work on the issue's branch and follow repository branch protection.
- If a user explicitly requests a one-off branch name that differs from this standard, follow that request for that task only and preserve the standard for future tasks.

## Completion and handoff

- Meet the task's acceptance criteria and keep direct call sites, tests, and documentation consistent.
- Review the diff for scope creep, secrets, generated files, and accidental behavior changes.
- In the final response, state the key outcome and any checks actually run. Clearly disclose incomplete work, unavailable validation, and unresolved decisions; do not claim payment verification or production readiness without evidence.
