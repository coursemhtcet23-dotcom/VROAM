# Liquibase database migrations

VROAM uses Liquibase formatted SQL migrations against the Supabase PostgreSQL database. The committed changelog defines the proposed MVP relational schema from [`docs/DATABASE_DESIGN.md`](../docs/DATABASE_DESIGN.md). Each forward migration must include an explicit rollback section. Never edit a migration that has already been applied to a shared database; add a new changeset instead.

## What's included

- `db.changelog-master.yaml` — ordered changelog entry point.
- `changelog/001-initial-schema.sql` — initial profiles, private details, communities, memberships, rides, requests, ride members, fares, fare shares, payments, notifications, and future ratings/reports/admin audit tables, with keys, checks, indexes, update timestamp triggers, and RLS enabled. The creator is automatically inserted as an active ride member by a database trigger.
- `.github/workflows/liquibase.yml` — pull-request migration validation against disposable PostgreSQL, including apply → rollback → re-apply; manual deployment/rollback workflow for the Supabase database.
- `liquibase.properties.example` — local connection settings template. Copy to `liquibase.properties`, fill in your project values, and keep it untracked.

The first changeset references Supabase's existing `auth.users` table. It intentionally does not create or alter Supabase-managed Auth schemas or objects.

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

Use a larger count to reverse that many most-recent changesets. `rollback-count 1` reverses only the last changeset; rolling back all five initial changesets removes the schema objects and **does not preserve application data**. Only do a full rollback on an empty/test database or after an approved backup and rollback plan. Prefer forward-fix changesets for production corrections.

## GitHub Actions behavior

- **Pull request:** Starts a temporary PostgreSQL instance, creates a minimal `auth.users` stub for CI only, validates the changelog, applies all five changesets, rolls them all back, and applies them again. It does not need production credentials and never connects to Supabase.
- **Manual dispatch:** Choose `update` or `rollback`, then provide `rollback_count` (defaults to `1`). For rollback, the workflow reverses that many **most recently applied** changesets. The count must be a positive whole number and cannot exceed the number of changesets currently applied. The job targets the protected `supabase-production` GitHub environment and uses its three database secrets. Require a human reviewer for that environment before enabling it for a live project.

A successful schema migration is not the same as an app-ready database. This initial migration enables RLS on every application table and adds **no permissive policies**, so client access fails closed until reviewed RLS policies and trusted workflow functions are added in later migrations. Do not expose a service-role key to the client to work around this. Also, the migration creates the schema and constraints; transaction-safe workflows for accepting requests, locking seats, and finalizing fares must be implemented and tested before production use.

## Schema implementation notes

- `profiles.id` references Supabase `auth.users.id`.
- Phone and UPI details are separated into `user_private_details`; verification timestamps remain null until real verification exists.
- `ride_communities` stores ride visibility; community membership alone does not grant ride visibility.
- Ride capacity is 1–4 total people including the creator. A partial unique index prevents duplicate active memberships; cross-row seat limits require a transaction-safe workflow and cannot be guaranteed by a simple `CHECK` constraint.
- A database trigger inserts the creator into `ride_members` atomically when a ride is created. Capacity enforcement for concurrent join acceptances still requires a transaction-safe workflow.
- `fare_shares` stores the immutable allocation (including creator's share); `payments` stores settlement separately for non-creator reimbursements. The schema prevents payer/receiver self-payment but the payment creation function must also verify payer and receiver against the fare share and ride creator.
- Controlled values use `CHECK` constraints to keep early schema evolution straightforward.
- Ratings, reports, and admin audit tables are included for the planned product model; their UI/permissions can remain out of MVP until approved.

## Adding future changesets

Add a new uniquely identified formatted-SQL file under `changelog/`, add its include to `db.changelog-master.yaml`, and include an explicit reverse `--rollback` for every change. Test both forward apply and rollback on a disposable PostgreSQL database via the PR workflow. Never reuse a changeset ID or edit applied changesets.
