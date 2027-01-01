# Release runbook and Play Store checklist

This is the operator's checklist for releasing VROAM on Android (Task 12). It covers configuration, database migrations, verification, the Android build and Google Play. **VROAM is not production ready until every item in the [readiness checklist](#readiness-checklist) is done**, including the decisions in [release blockers](#release-blockers-needing-a-decision).

Android package name: **`com.vroam.app`** (permanent once uploaded to Google Play).

## 1. Environments and secrets

| Value                                                       | Where it lives                                                                                               | Never                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Local: ignored `.env.local`. Builds: EAS environment variables (`preview`, `production`), visibility *plain text* | They are bundled into the app and visible to users, so only the publishable key is allowed |
| Supabase service-role key                                   | Nowhere in this project                                                                                      | In the app, the repo, EAS variables, logs or screenshots |
| Database URL, user, password (Liquibase)                    | GitHub environments `supabase-preview` and `supabase-production`, each with its own secrets (`SUPABASE_DB_URL`, `SUPABASE_DB_USERNAME`, `SUPABASE_DB_PASSWORD`); locally the ignored `liquibase/liquibase.properties` | In the repo or workflow logs                            |
| Google OAuth client secret                                  | Supabase dashboard → Authentication → Providers → Google                                                     | In the app or repo                                      |
| Android upload/signing key                                  | Managed by EAS (remote credentials) and Google Play App Signing                                              | In the repo (`*.jks`, `*.keystore` are ignored)         |
| Firebase `google-services.json` (push, VROAM-16)            | EAS file variable `GOOGLE_SERVICES_JSON` (visibility *secret*); locally the git-ignored project-root file    | In the repo                                             |
| FCM V1 service account key (push)                           | Uploaded to Expo (`eas credentials` or expo.dev → Credentials); delete the downloaded JSON afterwards          | In the repo, EAS variables or Supabase                  |
| Supabase secret key named `push_dispatch` (push)            | Supabase Vault (`push_dispatch_key`), set with `liquibase/operator/push-dispatch-setup.sql` in the SQL editor | In the app, the repo, files or chat                     |
| `EXPO_ACCESS_TOKEN` (optional, push)                        | Supabase Edge Function secret (`supabase secrets set`)                                                        | In the app or repo                                      |
| `GEOAPIFY_API_KEY` (address search, VROAM-17)               | Supabase Edge Function secret (`supabase secrets set`), read only by `geo-search`                             | In the app, the repo, tests, logs or chat               |

- In GitHub → Settings → Environments → `supabase-production`, add **required reviewers** so no one can run a production migration or rollback alone.
- Prefer a separate Supabase project for testing. Never run tests against production users' data.

## 2. Google sign-in and redirect URLs

Follow [AUTH_SETUP.md](AUTH_SETUP.md). For the release build:

1. Google Cloud → OAuth consent screen: app name VROAM, support email, privacy policy URL (section 9), scopes `openid`, `email`, `profile`. **Publish** the consent screen (out of "Testing") so any Google account can sign in.
2. Google OAuth client authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`.
3. Supabase → Authentication → URL configuration:
   - Site URL: `vroam://auth/callback`.
   - Redirect URLs: `vroam://auth/callback`. Remove the development wildcard `exp://**` from the production project (keep it only on a development project).
4. Release builds use the `vroam` scheme, so the redirect is always `vroam://auth/callback`.

## 3. Database migrations

1. Back up first (section 8).
2. Open a PR with the changeset; the Liquibase check validates, applies, rolls back every changeset and re-applies them on PostgreSQL 16.
3. After review and merge, run **Actions → Liquibase → Run workflow** with target `preview` and operation `update`, and test a preview build. Then run it again from `main` with target `production`; a reviewer approves the `supabase-production` environment.
4. In the Supabase SQL editor run `NOTIFY pgrst, 'reload schema';` so the API sees new functions.
5. Verify (section 4).

Changelogs up to `013-release-hardening.sql` must be applied before the release build is tested. Push notifications (VROAM-16) also need changelog `015-push-notifications.sql`, the `push-dispatch` Edge Function and the one-time setup in [NOTIFICATIONS.md](NOTIFICATIONS.md#owner-setup); without that setup the app works and the inbox fills, but no pushes are sent. Ride chat (VROAM-21) needs changelog `018-ride-chat.sql`, public Realtime access turned off, the daily purge scheduled and `push-dispatch` redeployed ([RIDE_CHAT.md](RIDE_CHAT.md#owner-steps-not-done-by-claude)). Booking a cab (VROAM-22) needs changelog `019-cab-handoff.sql` before the build that calls `request_to_join_with_cab_notice` and `get_ride_cab_locations` ([MAP_LOCATIONS.md](MAP_LOCATIONS.md#booking-a-cab-vroam-22)). Exact places required (VROAM-23) is the other way round: give testers the new build first, then apply changelog `020-require-pins.sql` (4 changesets, 72 in total) and run `NOTIFY pgrst, 'reload schema';`. The new build works on the database before 020; after 020, older builds can't post rides or send seat requests without both places pinned ([release order](MAP_LOCATIONS.md#exact-places-required-vroam-23)). The payment QR (VROAM-20) needs changelog `021-payment-qr.sql` (1 changeset, 73 in total) before the build that calls `get_payment_qr`; older builds don't call it, so applying 021 first is safe.

**Rollback vs forward fix:** fix production problems with a new forward changeset. Rollback runs the changesets' `--rollback` statements and **can drop tables, columns and data**. The workflow refuses a rollback unless `rollback_count` is a positive number and `confirm_rollback` is exactly `ROLLBACK <target> <count>`, and the environment reviewer must approve it. Never edit an applied changeset (including `001`).

## 4. Verify the live database

Run in the Supabase SQL editor after every migration. Each query should return **no rows**:

```sql
-- Tables without Row Level Security
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;

-- Any table privilege for signed-out users, or direct writes for signed-in users
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'));

-- Non-trigger functions signed-out users can call
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE')
  AND pg_get_function_result(p.oid) <> 'trigger';

-- Anything marked verified (no verification mechanism exists)
SELECT user_id FROM public.user_private_details
WHERE upi_verified_at IS NOT NULL OR phone_verified_at IS NOT NULL;
```

Also check `SELECT count(*) FROM public.databasechangelog;` equals the number of changesets (58 after changelog `017`). The same checks, and more, run automatically in `liquibase/tests/security.dbtest.mjs`. VROAM uses no Supabase Storage buckets; if one is added later it needs its own reviewed policies.

## 5. Staff, communities and test users

- Create the first admin with the SQL in [liquibase/README.md](../liquibase/README.md#admin-bootstrap-and-manual-operations). Add moderators the same way.
- Create real communities (for example NMIMS) in **Profile → Admin tools → Communities**. Do not seed fake communities, members or rides in production.
- For testing and for Google Play review, create dedicated test Google accounts, approve them into a test community, and remove them after testing (suspend in Admin tools; nothing is deleted).

## 6. Mobile deep links

The app handles `vroam://auth/callback`, `vroam://home`, `vroam://rides`, `vroam://profile` and `vroam://ride/<rideId>`. On a device with the release build installed:

```sh
adb shell am start -W -a android.intent.action.VIEW -d "vroam://ride/<rideId>" com.vroam.app
```

A ride the signed-in user may not see must show "not available". Google sign-in must return to the app (not a browser page).

## 7. Android build (EAS) and Google Play

One-time setup (on your computer; you log in yourself, never share passwords):

```sh
npm install --global eas-cli
eas login
eas init                       # links the project to your Expo account (adds the project id to app.json)
eas env:create --environment preview    --name EXPO_PUBLIC_SUPABASE_URL --value "https://<project-ref>.supabase.co" --visibility plaintext
eas env:create --environment preview    --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value "<publishable key>" --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value "https://<project-ref>.supabase.co" --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value "<publishable key>" --visibility plaintext
```

Commit the `app.json` change from `eas init` (the project id is not a secret). For push notifications also add the Firebase file and FCM key ([NOTIFICATIONS.md](NOTIFICATIONS.md#owner-setup), steps 1–3); a build without them works, but can't receive pushes. `.env.local` is not uploaded to EAS, so a build without these variables opens the app's configuration-error screen.

Builds (profiles are in `eas.json`):

```sh
eas build --platform android --profile preview      # installable APK for testers' phones
eas build --platform android --profile production   # signed .aab for Google Play
eas build --platform android --profile production-apk   # production database, as an APK for the team's phones
```

Or start a build from GitHub without a terminal: **Actions → EAS build → Run workflow** ([`.github/workflows/eas-build.yml`](../.github/workflows/eas-build.yml)), choose the profile and type the branch (default `main`). The job checks out that branch and starts the build on EAS without waiting; follow it and download the app on expo.dev. One-time setup: an Expo access token in the repository secret `EXPO_TOKEN`, and a required reviewer on the GitHub environment `eas-production` (GitHub creates `eas-preview` and `eas-production` on first use, without rules). Production builds are refused unless the branch is `main`. The workflow doesn't submit to Google Play or run Liquibase.

- `production-apk` is only for the team's own checks on production before the app is on Google Play. It uses the production database, so rides and payments made with it are real records. Uninstall it before installing VROAM from Google Play, which signs the app with a different key.
- Let EAS generate and keep the Android upload key the first time. The version code is managed remotely by EAS and increases on every production build; raise `expo.version` in `app.json` for user-visible releases.
- **The first .aab must be uploaded by hand** in Play Console (Testing → Internal testing → Create release). After that, `eas submit --platform android --profile production` can upload to the internal track as a draft (it needs a Google Play service-account JSON key, kept outside the repo).

Play Console steps:

1. Create a developer account (one-time US$25, identity verification) and create the app "VROAM", free, app.
2. **Store listing:** short and full description, the 512×512 icon (`assets/store/play-store-icon-512.png`), a 1024×500 feature graphic, and at least two phone screenshots from the release build (use test accounts; screenshots must not show real phone numbers or UPI IDs).
3. **Privacy policy URL:** `https://coursemhtcet23-dotcom.github.io/VROAM/privacy/` (section 9). **Account deletion URL** (App content → Data deletion): `https://coursemhtcet23-dotcom.github.io/VROAM/delete-account/`.
4. **App access:** sign-in is required, so give reviewers a test Google account that is already approved into a test community, with instructions.
5. **Data safety** (draft answers below), **Content rating** questionnaire, **Target audience:** 18 and over only (decision log #18), **Ads:** no ads. Complete the **Financial features** declaration: VROAM does not process payments; it opens the user's UPI app and records what riders report.
6. **Internal testing** first, then **closed testing**. A new personal developer account must run a closed test with at least **12 testers for 14 days** before it can apply for production access.

### Data safety (draft answers, check before submitting)

| Data type (Play category)               | Collected | Shared | Purpose                        | Optional          |
| --------------------------------------- | --------- | ------ | ------------------------------ | ----------------- |
| Name (Personal info)                    | Yes       | No     | App functionality, account     | No                |
| Email address (Personal info)           | Yes       | No     | Account management (sign-in)   | No                |
| Phone number (Personal info)            | Yes       | No     | Account management             | Yes               |
| Photos (profile photo URL from Google)  | Yes       | No     | App functionality              | No (from Google)  |
| User payment info (UPI ID)              | Yes       | No\*   | App functionality              | Yes               |
| Other user-generated content (ride labels, notes, pickup/drop-off) | Yes | No | App functionality   | No                |
| App interactions (requests, payment reports) | Yes  | No     | App functionality              | No                |
| Device or other IDs (Expo push token, VROAM-16) | Yes | No\*\* | App functionality (push notifications) | Yes (push can be off) |
| Other in-app messages (ride chat, VROAM-21, draft) | Yes | No | App functionality | Yes (nobody has to use the chat) |
| Other user-generated content (chat reports: reason, optional details; VROAM-21, draft) | Yes | No | App functionality; fraud prevention, security and compliance | Yes |
| Approximate and precise location (VROAM-17/18, draft) | Yes | No | App functionality (choosing ride places; coordinating pickups) | Yes (only on "Use my current location" or pins the user confirms) |

\* The payee's UPI ID goes to the payer's own UPI app only when the payer starts a UPI payment (a user-initiated action). Supabase and Google act as service providers. Data is encrypted in transit. Deletion: users delete their account themselves in the app (Profile → Delete account), effective at once, or ask by email from the deletion page (handled within 30 days); ride and payment records are kept anonymised (decision log #18). No contacts, files, advertising ID or analytics are collected. Location: see the VROAM-17/18 row. Pins are shown to other VROAM users on the same ride (the creator; accepted riders see pickups only), which the app explains before a pin is set; whether that changes the "Shared" answer is for the owner to confirm against Google's current Data safety guidance. The location wording is in `site/privacy/index.html` (VROAM-18 update) and must be published before the release that ships maps.

\*\* Sent through Expo and Google Firebase Cloud Messaging as service providers to deliver pushes; deleted on sign-out on that phone or account deletion. Draft privacy-policy wording is in [NOTIFICATIONS.md](NOTIFICATIONS.md#privacy-policy-and-data-safety-draft-changes-for-review); the app also requests the `POST_NOTIFICATIONS` permission (Android 13+).

Ride chat (VROAM-21): messages are seen only by the other people in the same ride, deleted 10 days after the chat closes; reported messages are kept until 30 days after the report is closed and can be read by VROAM staff; an account deletion clears the person's message text at once except in an open report; backups may hold deleted messages until they expire. In the **Content rating** questionnaire, answer that users can interact and exchange messages. Draft privacy-policy wording: [RIDE_CHAT.md](RIDE_CHAT.md#privacy-policy-and-data-safety-draft-changes-for-review).

## 8. Monitoring and backups

- **Backups:** check the Supabase plan's backup cover before launch. Without daily backups or point-in-time recovery, take a manual `pg_dump` (with the database password from a secure place) before every migration and store it securely outside the repo.
- **Monitoring:** Supabase dashboard (API errors, database health, Auth logs) and Play Console → Android vitals (crashes, ANRs). The app sends no crash reports or analytics of its own; adding a crash reporter needs a privacy review and a Data safety update.
- Logs must not contain phone numbers, UPI IDs, tokens or route details; the app logs nothing in release builds.

## 9. Privacy notice and consent

- The public privacy policy and account deletion pages are in [`site/`](../site/) and are published by the **Public pages** workflow (`.github/workflows/pages.yml`) to `https://coursemhtcet23-dotcom.github.io/VROAM/`. Only `site/` is published; `docs/` stays internal. **Owner, once:** repository Settings → Pages → Source: **GitHub Actions**, then run the workflow (or merge a change to `site/`). Have the wording reviewed (including for India's Digital Personal Data Protection Act, 2023) before closed testing.
- The app links to the policy from Sign-in (with the 18+ confirmation) and Profile → Privacy policy, and offers Profile → Delete account, which deletes the account at once ([ACCOUNT_DELETION.md](ACCOUNT_DELETION.md)). Email requests are handled by the operator with one SQL script ([liquibase/README.md](../liquibase/README.md#account-deletion-operations)).
- The profile setup screen says the phone number and UPI ID are required (VROAM-25) and that the phone number is not verified; the UPI screen says the format check is not verification ([UPI_VALIDATION.md](UPI_VALIDATION.md)).
- **Draft for owner review (VROAM-25), not published:** in the privacy policy (`docs/PRIVACY_POLICY.md` and `site/privacy/`), change the rows "Phone number (optional)" to "Phone number (required)" with "You type it during setup. It's required to use VROAM. Kept for ride coordination and account purposes. In the current version it is not shown to other users, and it is not verified", and "UPI ID (optional)" to "UPI ID (required)" with "You type it during setup. It's required, so riders who owe you a share can pay you in their UPI app. We only check that it looks like a UPI ID; we do not verify that it exists or belongs to you. You can change it in Profile but not remove it, except by deleting your account". In the Data safety table above, change **Optional** to **No** for *Phone number* and *User payment info (UPI ID)*. Add the live updates paragraph drafted in [NOTIFICATIONS.md](NOTIFICATIONS.md#privacy-policy-and-data-safety-draft-changes-for-review); its Data safety answers don't change.

## Known limitations

- No automatic UPI payment confirmation: VROAM never moves or verifies money. Riders report payments and the ride creator confirms them.
- UPI ID check is format only; no account, ownership or receive-capability verification. Phone numbers are unverified.
- Map pins are optional and only for choosing places and coordinating pickups (VROAM-17/18); no route matching, routing, pickup order, travel time or tracking. Distance split is disabled for new rides and never uses pins. Maps are untested on real devices so far; see [MAP_LOCATIONS.md](MAP_LOCATIONS.md#known-limitations).
- Ratings are future scope. Ride chat (VROAM-21) is one group chat per ride, untested on real devices so far; see [RIDE_CHAT.md](RIDE_CHAT.md#known-limitations). Push notifications are Android only and untested on real devices so far; see [NOTIFICATIONS.md](NOTIFICATIONS.md#known-limitations).
- Women Only rides are disabled until an eligibility and privacy policy is approved.
- Riders file reports only from ride chat (a message or a person); staff review them in Admin tools. Archived communities can be restored only with SQL.
- A creator can end a ride only after every rider's payment is confirmed (interim decision).
- Android only; no iOS release is planned in this task.

## Release blockers needing a decision

| #   | Decision                                                                                                                         | Why it blocks                                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Confirm interim product rules** in [DECISION_LOG.md](DECISION_LOG.md) #3, #4, #8–#16 and the VROAM-14 implementation choices in #18 (30-day processing time, what is kept) | They are working defaults chosen during development, not approved policy                                                                                           |

Account deletion, the privacy policy and the minimum age (18+) were decided in VROAM-14 (decision log #18).

Women Only, UPI verification and phone verification are not blockers: they stay disabled or labelled as unverified.

## Readiness checklist

| Area                                                         | Status                                                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Unit/component tests, lint, type-check, format               | Automated, passing (`npm test`, `npm run lint`, `npm run typecheck`, `npm run format:check`)                          |
| Migrations validate and round-trip on disposable PostgreSQL  | Automated (`npm run test:db`, `npm run test:db:pg`, GitHub Liquibase check)                                           |
| Whole-schema privilege review (every table, policy, function) | Automated (`security.dbtest.mjs`); `ratings` grants revoked in changelog `013`                                       |
| End-to-end journey in the database (all roles, money totals, privacy) | Automated (`journey.dbtest.mjs`)                                                                              |
| Concurrency (overbooking, duplicate finalization, payments, suspension) | Automated (`concurrency.pgtest.mjs`)                                                                        |
| Secrets not in code, history or bundle                       | Reviewed for this release; re-check the release bundle before upload                                                  |
| Rollback guarded                                             | Done: confirmation input, warning, protected environment (add required reviewers in GitHub)                            |
| App icon and Android config                                  | Done: VROAM icon, `com.vroam.app`, minimal permissions, `eas.json`                                                    |
| Changelogs up to `014` applied to the live Supabase project  | **Operator**                                                                                                          |
| Google OAuth consent screen published; Supabase redirect URLs for release | **Operator**                                                                                             |
| End-to-end test on a real Android release build with a test Supabase project | **Operator** (not run in development: no test-project credentials, no device build yet)              |
| Figma comparison of key screens at one device size            | Not re-run for release (Figma API access unavailable); known deviations are in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Expo and Play Console accounts, store listing, Data safety, content rating | **Owner**                                                                                                |
| Account deletion, privacy policy, target audience            | Built (VROAM-14). **Owner:** enable GitHub Pages, review the policy wording, test account deletion (its Supabase Auth step is untested) on a non-production Supabase project |
| Closed test: 12 testers for 14 days                          | **Owner**                                                                                                             |
| Push notifications (VROAM-16)                                | Built and tested without devices (database, Edge Function logic, app). **Owner:** Firebase, FCM key, `push_dispatch` key, deploy, operator SQL, then the [real-device tests](NOTIFICATIONS.md#real-device-test-steps); update the privacy policy and Data safety first |
| Map locations (VROAM-17)                                     | Built and tested without devices (database, Edge Function logic, app). **Owner:** `GEOAPIFY_API_KEY`, changelog 016, deploy `geo-search`, new build, then the [real-device tests](MAP_LOCATIONS.md#real-device-test-steps); publish the location privacy wording and Data safety answers first |
| Riders' pins (VROAM-18)                                     | Built and tested without devices (database, app). **Owner:** apply changelog 017, new build, then the [real-device tests](MAP_LOCATIONS.md#riders-pins-real-device-test-steps); review and publish the updated privacy policy with that release |
| Booking a cab (VROAM-22)                                     | Built and tested without devices (database, app); Uber's link and pasting checked by hand on one Android phone. **Owner:** apply changelog 019, new build, then the [real-device tests](MAP_LOCATIONS.md#booking-a-cab-real-device-test-steps); review and publish the privacy wording and Data safety answer ([draft](MAP_LOCATIONS.md#booking-a-cab-vroam-22-draft-changes-for-review)) with that release |
| Exact places required (VROAM-23)                             | Built and tested without devices (database, app). **Owner:** new build to testers first, then backup, apply changelog 020 and reload the schema; then the [real-device tests](MAP_LOCATIONS.md#exact-places-required-real-device-test-steps); review the privacy wording ([draft](MAP_LOCATIONS.md#exact-places-required-vroam-23-draft-changes-for-review)) with that release |
| Pay by UPI: payment QR and copy-and-pay (VROAM-20)          | Built and tested without devices (database, app; local native module `modules/upi-apps` compiled locally). "Open UPI app to pay" removed. **Owner:** apply changelog 021 and reload the schema, then a new EAS build to testers (a JavaScript-only update can't add the native module); then on phones with UPI apps: the creator's "Show payment QR" scans in Google Pay, PhonePe and Paytm with the right name and amount, and paying ₹1 that way works; copy-and-pay opens the only app, or "Open which UPI app?" with several, and the copied UPI ID pastes into "Pay UPI ID"; review the privacy wording ([draft](UPI_VALIDATION.md#privacy-policy-draft-change-for-review)) with that release |
| Ride chat (VROAM-21)                                         | Built and tested without devices (database, push dispatcher, app). **Owner:** apply changelog 018, turn off public Realtime access, schedule the purge, redeploy `push-dispatch`, new build, then the [real-phone tests](RIDE_CHAT.md#testing-on-real-phones); review and publish the privacy policy, Data safety and chat terms drafts ([RIDE_CHAT.md](RIDE_CHAT.md#privacy-policy-and-data-safety-draft-changes-for-review), [TERMS_OF_USE.md](TERMS_OF_USE.md)) with that release |
| Backend interface and AWS plan (VROAM-26)                    | Built and tested without devices: no change for users; sessions stay signed in by design. **Owner:** apply changelog 024 on preview (the app and functions released today keep working with it), deploy `push-dispatch` and `geo-search` to preview, then a `preview` build. Check on two phones: updating the app keeps you signed in; sign-out and sign-in; map search; a full ride with chat, live updates, push, fare and payment; account deletion. Then the same order on production: database, functions, app |
| Fixes and live updates (VROAM-25)                            | Part 1 built and tested without devices: the UPI app list now includes apps that register only for `upi://pay` (Google Pay), see [UPI_VALIDATION.md](UPI_VALIDATION.md#2-copy-the-upi-id-and-pay). **Owner:** new EAS build (`preview`), then on a phone with Google Pay and at least one other UPI app: Pay share → UPI → **Copy UPI ID and open UPI app** lists Google Pay and the others by name; choosing Google Pay opens its home screen; a phone with only one UPI app opens it directly; a phone with none says so Part 2: **Book a cab** has one **Open in Uber** button (pickup, stops in the creator's order, final drop-off; just the two places when there are no stops). **Owner:** on a phone with Uber, run the [booking a cab steps](MAP_LOCATIONS.md#booking-a-cab-real-device-test-steps) 5 and the stops steps 1–6. Part 3: phone number and UPI ID required (decision log #28). **Owner:** apply changelog 022 to staging, then production, *after* the new build reaches testers (older builds then show “Your profile isn't set up yet” when finishing setup without a UPI ID, and “Finish setting up your profile before posting a ride” when someone without both details posts or requests a seat); on a phone: new sign-up needs both, half-finished setup resumes filled in, an existing account without a UPI ID is asked for both on Create Ride and Request to join, Profile → Phone number changes but can't remove it. Part 4: live updates and in-app banners (decision log #29). **Owner:** apply changelog 023 (with 022) to staging, then production; no Supabase setting changes are needed (Realtime stays private-only, as set for VROAM-21). Run the [two-phone live update steps](NOTIFICATIONS.md#live-updates-vroam-25-two-phones). Review the privacy policy and Data safety drafts in the PR before publishing |
