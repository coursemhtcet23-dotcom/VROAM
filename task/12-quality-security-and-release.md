# Task 12 — Quality, Security, and Release Readiness

**Depends on:** Tasks 00–11  
**Deliverable:** Integrated acceptance suite, security/privacy checks, and a release runbook.

## Claude prompt

Review the complete implemented MVP against `README.md`, `docs/USER_FLOWS.md`, `docs/DATABASE_DESIGN.md`, every task in this folder, and the Figma screens. Do not add unrelated product features. Fix only issues needed for the defined scope. Validate end-to-end from fresh install and Google sign-in through profile/community setup, feed discovery, create ride, join request, accept/reject, early start, fare finalization, UPI/cash payment report, creator confirm/dispute, completion and history.

Run all unit/component tests, typecheck, lint, format check, DB migration validation/apply/rollback round-trip in disposable PostgreSQL, and E2E tests against test-only Supabase credentials. Review RLS for every exposed table, Storage policies if any, RPC execute grants, Auth callback configuration, environment-variable exposure, logs and personal data. Do not claim security certification or payment-provider verification. Do not use production customer data in tests.

Add a release checklist documenting: Google OAuth provider and redirect URLs; Supabase environment config; Liquibase connection secrets/environment protection; apply migrations and verify; RLS policy verification; test users/communities; mobile deep links; privacy notice and consent for phone/UPI data; monitoring/backups; rollback vs forward-fix policy. Any schema change goes in a new Liquibase changeset. Ensure the `rollback_count` workflow input cannot be used accidentally without the protected environment/review and clearly warns that rollback may drop schema/data.

Compare key screens to Figma at a consistent device size. Record known deviations and resolved product decisions (Women Only, UPI format validation vs real account verification, creator end-with-unpaid policy, optional phone verification). Unresolved critical behavior must be disabled or visibly pending—not guessed. For UPI, verify the documented basic format check is backend-authoritative, private data is not leaked, and neither a matching pattern nor return from an external UPI app is represented as proof of account ownership, receive capability, or payment. Keep `upi_verified_at` null absent an approved real verification mechanism.

## Acceptance criteria

- Critical user journeys pass on supported platform(s), including network/error/empty/race cases.
- RLS and RPC tests cover owner, community member, ride participant, creator, admin, unrelated and anonymous actors.
- No secrets in code, git history introduced by this work, logs, screenshots or app bundle.
- Fare allocation and settlement totals reconcile; no client can overbook or self-confirm payment.
- UPI shape validation has positive and negative tests at client and backend boundary as applicable; invalid values cannot be persisted through direct calls; validation does not set `upi_verified_at`.
- All migrations validate and round-trip on disposable PostgreSQL; production changes only through reviewed workflow.
- Release runbook lists known limitations: no automated UPI confirmation, no maps/route matching, ratings future scope, chat not implemented unless approved.

## Verification

Report commands, test results and any unavailable checks accurately. Do not say “production ready” if OAuth config, policies, live integrations, platform builds or product decisions remain unverified. Produce a concise final readiness checklist and block release for unresolved authorization or money-calculation issues.