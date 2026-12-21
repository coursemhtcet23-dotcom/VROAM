# VROAM MVP — Claude Implementation Task Pack

This folder breaks the VROAM MVP into small, ordered implementation prompts for Claude Code. Complete **one task at a time**, in order, and do not start a later task until the current task's acceptance criteria and checks pass.

## Product and technical baseline

- Product brand: **VROAM**. The Figma file title still has the old name; the product screens use VROAM.
- Client: **React Native + Expo + TypeScript** (chosen for this implementation sequence).
- Backend: **Supabase Auth (Google OAuth) + PostgreSQL**; migrations are managed with Liquibase.
- Currency: **INR (₹)**.
- The first community is NMIMS. Ride capacity is at most four people total, including the creator.
- The app does not custody money. UPI is a direct external-app handoff; without a payment-provider integration, a rider report is not proof of payment. Creator confirmation or dispute is the MVP authority.
- Use [Product overview](../README.md), [Figma flows and screens](../docs/USER_FLOWS.md), [database design](../docs/DATABASE_DESIGN.md), [UPI ID validation and privacy](../docs/UPI_VALIDATION.md), and [Liquibase guide](../liquibase/README.md) as product references.
- Figma file: [VROAM MVP screens](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP). The frame-specific links are in `docs/USER_FLOWS.md` and the relevant task files.

## Important current database state

The initial Liquibase schema has already been applied to the Supabase project. Treat `liquibase/changelog/001-initial-schema.sql` as **immutable**. Never rewrite or amend an applied changeset to make it match implementation. Any necessary schema changes or security policies must be added as new, uniquely identified Liquibase changesets with explicit rollback scripts, then tested in disposable PostgreSQL before deployment.

The initial schema enables RLS on all app tables and deliberately has **no permissive policies**. Therefore client data access is expected to fail closed until reviewed RLS policies and trusted transaction-safe database functions are added. Do not solve that by disabling RLS or shipping a Supabase service-role key to the app.

## How to run each prompt

1. Open the repo in Claude Code and start with `00-foundation-and-product-lock.md`.
2. For **every** task, provide the task file plus these shared references as context: root `README.md`, `docs/USER_FLOWS.md`, `docs/DATABASE_DESIGN.md`, `docs/UPI_VALIDATION.md`, and `liquibase/README.md`. Also provide the prerequisite task files listed at the top of the task. The task files link directly to the relevant Figma frames; open those designs when implementing their screens. These are Figma links, not screenshots copied into the task folder.
3. Ask Claude to inspect the actual repository and current branch before editing. The repo may have new implementation files by then; preserve them.
4. Review the diff, run the stated checks, and verify acceptance criteria yourself.
5. Commit or checkpoint the passing task before moving to the next task.
6. If Claude finds a mismatch with the product docs, stop and resolve it rather than silently inventing behavior.

Each task defines its scope, dependencies, Figma references, implementation notes, acceptance criteria, and tests. Claude must not implement future tasks “for convenience.”

## Task sequence

The execution order below intentionally puts **ride creation before feed discovery**: build the ride creator flow first, then implement the feed that lets members find rides. Task filenames and Jira labels retain their original task numbers for traceability; follow this execution order and the dependencies in each file.

| Order | Task file | Outcome |
| ---: | --- | --- |
| 00 | [Foundation and product lock](00-foundation-and-product-lock.md) | Confirm repo state, configure Expo/TypeScript foundation, record decisions and environment placeholders |
| 01 | [Design system and navigation](01-design-system-and-navigation.md) | Reusable visual tokens/components and route structure matching the mobile Figma |
| 02 | [Google authentication and onboarding](02-google-auth-and-onboarding.md) | Supabase Google sign-in, session handling, and profile completion |
| 03 | [Communities and membership](03-communities-and-membership.md) | Community browse, join/apply/leave states, profile membership, secure RLS |
| 04 (file Task 05) | [Ride creation](05-ride-creation.md) | Audience, route/details, review/post flow, creator membership, atomic writes |
| 05 (file Task 04) | [Home and ride discovery](04-home-and-ride-discovery.md) | Community home/feed, filtering, empty/loading/error states, visibility rules |
| 06 | [Join requests](06-join-requests.md) | Joiner request flow and creator accept/reject with concurrency-safe capacity |
| 07 | [Ride lifecycle and controls](07-ride-lifecycle.md) | Lobby, early start, leave/remove/cancel, allowed state transitions |
| 08 | [Fare calculation](08-fare-calculation.md) | Actual fare capture, transparent equal/distance allocation, immutable shares |
| 09 | [Settlement](09-settlement.md) | UPI handoff and cash, report/confirm/dispute states without false verification |
| 10 | [Notifications and history](10-notifications-and-history.md) | In-app notifications, ride/payment history, profile/settings minimum |
| 11 | [Admin and community operations](11-admin-and-operations.md) | Protected admin tasks for communities, approvals, user/report actions, audit |
| 12 | [Quality, security, and release](12-quality-security-and-release.md) | End-to-end verification, privacy review, release readiness and operational checklist |

## Cross-task rules

- Keep components and data access typed; no `any`, silent catches, fake success states, hardcoded credentials, or service-role key in the client.
- Use the existing design and architecture; prefer the smallest modular app, not premature microservices.
- All secrets stay in local ignored environment files or GitHub environment secrets. Commit only `.env.example` placeholders.
- Database writes that span multiple rows or enforce lifecycle/capacity must be transactional and idempotent where retries are possible.
- Test access using authenticated Supabase user contexts, not just privileged SQL/editor access.
- Never expose another user's phone number or private UPI ID by default. Do not claim phone or UPI verification unless a real verification mechanism exists.
- UPI input uses basic backend-authoritative format validation only; see `docs/UPI_VALIDATION.md`. Format validity is not account/ownership verification or proof of payment, and must not set `upi_verified_at`.
- Keep ratings as future scope; do not build chat unless separately approved. The design has a ratings concept marked future scope and no dedicated ride group-chat screen.
- `Women Only` appears in the Figma and schema but eligibility rules are unresolved. Do not enforce or advertise it as a reliable safety guarantee until the product owner approves a privacy-safe eligibility policy. If unresolved, keep the option disabled or feature-gated and document that decision.
- No map/geospatial matching in the MVP. Route fields are labels and user-entered pickup/drop-off areas; do not fabricate route distances.
- Do not use database rollback as routine deployment strategy. Production corrections should normally be forward migrations. Full rollback drops data.

## Completion definition

The MVP is complete when the core authenticated rider journey works from onboarding through community-scoped ride discovery, creation, join approval, start/early start, actual fare and reproducible split, direct UPI/cash settlement status, ride completion, and user history—with RLS protecting every exposed table and automated tests covering critical state and permission boundaries.
