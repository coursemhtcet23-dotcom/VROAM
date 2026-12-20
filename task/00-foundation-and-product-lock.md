# Task 00 — Foundation and Product Lock

**Depends on:** None  
**Deliverable:** Repository inspected, implementation baseline set, Expo app foundation and decision record  
**Do not:** Build feature screens or modify the deployed initial Liquibase changeset.

## Claude prompt

You are implementing the VROAM MVP in this repository. Before changing anything, inspect the repository tree, current Git status/branch, `README.md`, `docs/USER_FLOWS.md`, `docs/DATABASE_DESIGN.md`, and `liquibase/`. Treat the existing database migration as deployed and immutable. Preserve unrelated work. If the repository already contains an app, adapt it rather than generating a second app.

The approved client baseline for this task sequence is **Expo + React Native + TypeScript**. Use the existing package manager if one is present; otherwise choose and document one, then create the smallest Expo TypeScript app foundation. Keep product code in a clear `src/` layout. Do not add a backend framework or microservices. Do not add dependency packages until you verify they are needed and check current stable compatible versions.

Create/update only project foundation artifacts: app entry/config, strict TypeScript configuration, formatting/lint/test scripts, `.gitignore`, `.env.example`, and a short architecture/decision document under `docs/`. Do not add real credentials. Required client variables should be named clearly (e.g. Supabase project URL and publishable/anon key); document that the publishable key is not a secret but RLS is mandatory. Never use the service-role key in a client build. Keep `liquibase/liquibase.properties` ignored and do not place database credentials in `.env.example`.

Record unresolved product decisions rather than making them up: UPI account/ownership verification method; women-only eligibility; if creator may end with outstanding/disputed settlement; phone-number verification; maps are out of MVP; ride chat and ratings are out of MVP unless explicitly re-approved. Keep monetary units INR and group size max four including creator. **Decision already made for UPI input:** implement optional, free, basic format-only validation on the backend (with optional client-side feedback) as documented in `docs/UPI_VALIDATION.md`. It does not verify account existence, ownership, activity, or payment receipt; never set `upi_verified_at` from format validation.

## Acceptance criteria

- One buildable Expo TypeScript app exists; app starts on iOS/Android simulator or Expo Go according to supported project setup.
- TypeScript strict mode is enabled; lint, format-check, and test commands exist and run.
- Environment template has placeholders only; actual `.env*`, Supabase secrets, and Liquibase credential file are ignored.
- README/docs link to the new task pack and identify the chosen app framework.
- A decision log records approved baselines and unresolved product decisions without silently turning them into features, and records the UPI format-check boundary.
- No feature workflow, schema alteration, real credential, or service-role access is added in this task.

## Verification

Run the package install only if manifests changed, then the project's format check, lint, typecheck, unit test command, and Expo config/start validation. Report exact commands and failures. Inspect Git diff for secrets and accidental generated files before completion.