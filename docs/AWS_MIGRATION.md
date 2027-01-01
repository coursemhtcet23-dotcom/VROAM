# Moving from Supabase to AWS

VROAM runs on Supabase. This is the plan for a move, kept ready in case one is ever needed (VROAM-26). **Nothing on AWS exists yet**, and no AWS code may be written before the product owner approves a move.

Costs and limits below were read on **1 January 2027**. Check them again when planning a move.

## When to move

Growth alone is not a reason: Supabase's paid plans raise every limit VROAM is near. Compare with an upgrade first, and consider a move only when one of these stays true for two months:

| Trigger | First try |
| --- | --- |
| The Supabase bill is more than twice a written AWS estimate that includes the time to run it | Remove waste; check compute size |
| More than 80% of the plan's live connections or messages a second at peaks (Pro: 500 connections included, more at a price) | Turn off the spend cap, or ask Supabase for a higher limit |
| Database CPU above 70% at peaks after slow queries and indexes were fixed | A larger Supabase compute size |
| A contract or law needs something Supabase can't offer | Supabase Team plan, or another region |
| Supabase outages break an agreed service level | Supabase support |

AWS also means running servers, updates, alarms and on-call work that Supabase does today. Plan for someone to own that.

## What is ready

| Part | State |
| --- | --- |
| App | Everything above `src/platform/` uses VROAM's own interface, `src/platform/backend.ts`. Only `src/platform/supabase/` knows Supabase; a lint rule keeps it so. |
| Business rules and access checks | In PostgreSQL functions and policies, managed by Liquibase. They move unchanged. |
| Supabase-only database actions | In four functions: `platform_send_live_signal`, `platform_call_push_sender`, `platform_secret`, `platform_clear_sign_in` (changelog 024). |
| Standard PostgreSQL | `liquibase/compat/standard-postgres.sql` supplies `auth.uid()`, the roles, and the sign-in and live-update tables. Every pull request applies all changelogs on PostgreSQL 16 with only that file. |
| Server functions | `geo-search` and `push-dispatch` keep their logic in `handler.ts` and the files it uses. Only `index.ts` is Supabase. |
| Data | `liquibase/migrate/check.mjs`, `copy.mjs` and `verify.mjs`, rehearsed by `liquibase/tests/migrate.pgtest.mjs`. |

Not ready, and only built after a move is approved: the AWS services, the app's AWS implementation of `backend.ts`, and the maintenance and required-update screens.

## What replaces what

| Supabase | Suggested | Other option | Trade-off |
| --- | --- | --- | --- |
| PostgreSQL | **Amazon RDS for PostgreSQL**, Multi-AZ | Aurora PostgreSQL | RDS is simpler and cheaper at small sizes; Aurora scales further |
| Data API | **PostgREST** in a container (the open-source tool Supabase uses) | A small API that calls the same functions | PostgREST keeps every function call, role and policy as it is; an API is more code to secure |
| Google sign-in and sessions | **A small service** that checks Google's sign-in and issues VROAM's own token, with `sub` = the existing user id and `role` = `authenticated` | Amazon Cognito | Cognito gives each person its own new id, so VROAM's id would have to be added to its tokens and tested; the service is less to run but is security code that needs review |
| Realtime | **API Gateway WebSockets** with a worker that reads the outbox table | AppSync Events | Both need a worker. API Gateway closes each connection after 2 hours, or 10 idle minutes, so the app must reconnect |
| Edge Functions | **AWS Lambda**, reusing `handler.ts` | The same container as PostgREST | Lambda needs no server |
| Vault and `pg_net` | **Secrets Manager**, and a worker or schedule that starts the push sender | The `aws_lambda` extension on RDS | RDS has no `pg_net` |
| `pg_cron` | `pg_cron` on RDS, or EventBridge Scheduler | | Two jobs today: `vroam-push-dispatch` and `ride-chat-purge` |

Firebase, Expo push, Geoapify, OpenFreeMap and Uber links do not change.

### Cost guide

| Item | Price read on 1 January 2027 |
| --- | --- |
| RDS PostgreSQL `db.t4g.small`, one server, Mumbai | about US$31 a month; about double with a standby; storage and backups extra |
| API Gateway WebSockets (US East example) | US$1.00 per million messages and US$0.25 per million connection minutes |
| Cognito, if chosen | 10,000 monthly users free with Google sign-in, then US$0.015 each (Essentials) |
| PostgREST container, load balancer, network, logs, Lambda | Estimate in the AWS calculator; often more than the database at a small size |

Sources: [RDS prices by region](https://www.bytebase.com/dbcost/rds/instance/db.t4g.small/), [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/) and [WebSocket limits](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html), [Cognito pricing](https://aws.amazon.com/cognito/pricing/), [PostgREST authentication](https://docs.postgrest.org/en/stable/references/auth.html).

## Before a move: old app versions

Installed apps contain the Supabase address, so they stop working when Supabase is switched off. Well before a move, and best before the public launch, release an app that reads from an address VROAM controls, not from Supabase:

- a **maintenance message**, and
- a **minimum app version** that shows "Please update VROAM".

Wait until at least 95% of active users have a version with both. The app's texts that name Supabase (the sign-in screen, the setup error screen and the privacy policy) also change then.

## Steps

Times are for a database under 5 GB. Rehearse with preview first, then with a copy of production.

| # | Step | Owner | Time | Go only if |
| --- | --- | --- | --- | --- |
| 1 | Approve the move, budget and date; create the tickets below | Product owner | 1 week | A trigger above is met |
| 2 | Release the maintenance and required-update screens | Developer | 2 weeks, then wait | 95% have them |
| 3 | Set up AWS in Mumbai: account with MFA, network, RDS (same PostgreSQL version or newer, encrypted, daily backups with point-in-time recovery), secrets, alarms | Developer | 1–2 weeks | A backup was restored |
| 4 | Build and review the sign-in service, PostgREST, live updates, Lambdas and `src/platform/aws`; replace the four `platform_*` functions through Liquibase | Developer | 4–8 weeks | All tests and a security review pass |
| 5 | **Rehearse with preview**: steps 7–10 on preview's data, then a full ride on two phones | Developer | 2–3 days | Verify passes; times written down |
| 6 | Update the privacy policy and Play Console Data safety (new processor and place), and tell users the date | Product owner | 1 week | Published |
| 7 | Turn on the maintenance message; switch off the two scheduled jobs; revoke the app's access to Supabase so nothing more is written | Developer | 10 min | No writes for 5 minutes |
| 8 | Take a last Supabase backup. On the empty target run `standard-postgres.sql`, then Liquibase `update`, then the three scripts | Developer | 30–60 min | Verify says "Verified" |
| 9 | Run the release check on AWS with two staff phones: sign-in, ride, request, chat, push, fare, payment | Both | 30 min | Everything works |
| 10 | **Decision point.** Release the AWS app version, raise the minimum version, end maintenance | Product owner | 10 min | Step 9 passed |
| 11 | Watch errors, sign-ins, payments and costs | Developer | 2 weeks | |
| 12 | Keep Supabase read-only for 30 days, then take a last encrypted backup and delete the project | Product owner | | Nothing needs it |

The Play Store takes time to approve and deliver an update, so upload the AWS version before step 7 and hold it for release.

### Running the scripts

They need Node and the PostgreSQL client tools (`psql`), on a computer or server that reaches both databases. Type the addresses in the terminal only; never save them in a file.

```sh
export SOURCE_DATABASE_URL='postgresql://postgres.<ref>:<password>@<session pooler host>:5432/postgres?sslmode=require'
export TARGET_DATABASE_URL='postgresql://<owner>:<password>@<rds host>:5432/vroam?sslmode=require'

psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f liquibase/compat/standard-postgres.sql
# Liquibase update on the target, as in liquibase/README.md
node liquibase/migrate/check.mjs     # versions, extensions, anything that would not move
node liquibase/migrate/copy.mjs      # all or nothing
node liquibase/migrate/verify.mjs    # rows, money totals, links and access rules
```

- The scripts never write to the source, refuse a Supabase target and a target with data, and show table names and counts only.
- Copied: every VROAM table, and each person's user id, email, name and photo from Google, and Google account id. Not copied: sessions and tokens.
- The target's database owner must be allowed to set `session_replication_role`, which stops triggers from running a second time. `check.mjs` tests this; confirm it on RDS in the first rehearsal.
- `verify.mjs` leaves out the four `platform_*` functions, because a move replaces them.

### Less downtime for a larger database

If a rehearsed copy takes more than about an hour, use PostgreSQL logical replication instead of `copy.mjs`: build the target the same way, subscribe it to the source's `public` tables, `auth.users` and `auth.identities`, and keep the schema frozen. In the window, wait until it has caught up, set the sequences, stop the subscription and run `verify.mjs`. Every VROAM table has a primary key, which replication needs (`check.mjs` tests this). It needs its own rehearsal.

## People and their accounts

- User ids never change: rides, payments and chats all point at them.
- People sign in with Google once more. The sign-in service finds them by **Google account id** (`auth.identities.provider_id`), never by email alone, and uses their old user id. `check.mjs` reports anyone without one.
- A person who deleted their account has no Google id left, so signing in again makes a new account, as today.
- Phones register for push again when the new app first opens.

## Going back

- **Before step 10:** end maintenance on Supabase, restore the app's access and the two jobs. Nothing is lost.
- **After step 10:** AWS has new rides and payments that Supabase doesn't. Going back would lose them or split the records, so fix forward. Never let both accept changes.

## Tickets to create when a move is approved

1. Maintenance and required-update screens
2. AWS account, network, RDS, backups and alarms
3. Sign-in service, with a security review
4. PostgREST and access tests
5. Live-update service
6. Push and address search on Lambda, and the scheduled jobs
7. `src/platform/aws` and the app release
8. Rehearsal, move day and clean-up
9. Privacy policy and Data safety changes

## Keeping this plan true

Any change that adds or changes a Supabase feature, a table outside `public`, a scheduled job, a server function or a secret must update this page and, where needed, the scripts. The rules are in [`CLAUDE.md`](../CLAUDE.md#keep-the-backend-portable).
