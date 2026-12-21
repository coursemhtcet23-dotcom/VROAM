# VROAM Architecture and Decision Log

Status of decisions as of Task 05 (Task 00: VROAM-2; Tasks 01–02: VROAM-3 and VROAM-4; Task 03: VROAM-5; Task 05: VROAM-7, done before Task 04). Unresolved items are **not** implemented; gated behavior must stay disabled or feature-flagged until the product owner decides.

## Approved baselines

| Area                | Decision                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Client              | Expo + React Native + TypeScript (strict), single app at the repository root, product code in `src/`                                   |
| Package manager     | npm (`package-lock.json` committed)                                                                                                    |
| Backend             | Supabase Auth (Google OAuth) + PostgreSQL; no extra backend framework or microservices                                                 |
| Migrations          | Liquibase. `liquibase/changelog/001-initial-schema.sql` is deployed and immutable; changes go in new changesets with explicit rollback |
| Currency / capacity | INR; at most 4 people per ride including the creator                                                                                   |
| Maps                | Out of MVP. No route-distance data is invented                                                                                         |
| Money               | VROAM does not hold money. UPI is an external handoff; payment states are payer-reported, creator-confirmed, or disputed               |
| Chat / ratings      | Out of MVP unless explicitly re-approved                                                                                               |
| Tooling             | `npm run lint`, `format:check`, `typecheck`, `test`; ESLint (eslint-config-expo), Prettier, Jest (jest-expo)                           |
| Line endings        | LF enforced by `.gitattributes` so format checks behave the same on Windows                                                            |
| Navigation (Task 01) | React Navigation 7 (native stack + bottom tabs), typed param lists; tabs Home / Rides / Profile; deep-link scheme `vroam`            |
| Auth (Task 02) | Google via Supabase Auth only (PKCE, expo-web-browser), session in expo-secure-store; see [AUTH_SETUP.md](AUTH_SETUP.md) |
| Profile data (Task 02) | Changelog `002-auth-onboarding.sql`: owner-only RLS, column-limited grants, onboarding RPCs, UPI/phone/name checks |
| Communities (Task 03) | Changelog `004-communities-membership.sql`: read-only RLS, membership writes only through `join_community`/`leave_community`, history in `community_membership_events`; DB tests via PGlite (`npm run test:db`) |
| Ride creation (Task 05) | Changelog `005-ride-creation.sql`: `create_ride` (transactional, idempotent per `client_request_id`, caller is creator), dedicated `meeting_point`, rides must have an audience; native date/time picker `@react-native-community/datetimepicker` (Expo SDK pin) |
| UI foundation (Task 01) | Inter font, tokens from Figma, shared components in `src/components`; see [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)                  |

## Environment and secrets

- `.env.example` holds placeholders only; real `.env*` files and `liquibase/liquibase.properties` are git-ignored.
- Client variables: `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The publishable key is not a secret, **but Row Level Security is mandatory** on every exposed table. The initial schema enables RLS with no permissive policies, so client access fails closed until reviewed policies are added.
- The service-role key, database passwords, and OAuth secrets must never be in the client, source, or examples.

## UPI format-check boundary

Per [UPI_VALIDATION.md](UPI_VALIDATION.md): UPI input gets optional, free, basic format-only validation (backend-authoritative, optional client mirror). It does not verify account existence, ownership, activity, or payment receipt, and must never set `upi_verified_at`. Implemented in Task 02: client mirror in `src/features/onboarding/validation.ts`, authoritative `user_private_details_upi_id_format` constraint in changelog 002. Clients have no privilege to write `upi_verified_at`, and changing the UPI ID clears it.

## Unresolved product decisions (not implemented)

1. **UPI account/ownership verification method**: no mechanism chosen; the Figma "Verify"/"UPI Verified" wording cannot be used until one exists.
2. **Women Only eligibility**: no eligibility or privacy policy; keep the option disabled/feature-gated and do not advertise it as a safety guarantee.
3. **Ending a ride with outstanding or disputed settlement**: undecided whether a creator may do so and how balances appear in history.
4. **Phone-number verification**: undecided; phone numbers are treated as unverified (labelled as such in profile setup).
   **Interim choices in Task 02, to confirm:** phone is **optional** at onboarding and accepted only as an Indian mobile number stored in E.164 (`+91XXXXXXXXXX`); the DB check allows any E.164 number. Change these if the product owner decides otherwise.
7. **Profile visibility to other users**: Task 02 policies allow users to read only their own profile. Which fields community members, requesters and accepted riders may see is still open and must be added with later tasks. Interim (Task 04): ride discovery shows only the ride creator’s display name and profile photo (as in Figma 2:30), through the discovery functions; profile rows stay owner-only.
8. **Community membership rules (interim choices in Task 03, to confirm):** a `rejected` user cannot request again; a `removed` user cannot rejoin themselves; a `pending` request cannot be withdrawn by the user (only `active` memberships can be left); a pending request becomes active if the community is later made open; onboarding may be finished without joining any community. Community-specific eligibility (for example “Verify student status”) has no data model yet, so restricted rows show the generic “Admin approves requests” copy.
5. **Distance-based split**: formula, input source, and rounding policy are not approved; do not fabricate distances. Task 05 shows “Distance Based” disabled and `create_ride` refuses `distance`, so every new ride uses equal split until this is decided.
9. **Ride creation rules (interim choices in Task 05, to confirm):** departures must be in the future and at most 30 days ahead; the meeting point and note are optional; ride types offered are Cab/Auto/Bike (the schema’s `other` is not offered); an audience may contain 1–20 communities; Women Only is not offered and `gender_preference` stays `everyone` (Figma 2:38 copy: “Women-only matching is not in the MVP”). A post retried with the same request key after the draft was edited returns the ride saved by the first attempt; the posted screen shows the saved values.
10. **Ride discovery rules (interim choices in Task 04, to confirm):** the feed is per community and requires active membership of that community; it lists open rides that have not departed, including full ones (shown as full and not joinable); audience labels show only the communities the viewer belongs to (the creator sees all); the ride note is shown on the ride screen to anyone who can see the ride, the meeting point only to the creator and accepted riders; a creator or accepted rider keeps access to the ride after leaving its communities; Women Only rides (none can be created yet) are never shown through membership; filters offered are route search, departure day (any/today/tomorrow), ride type and seats needed. The Members and Announcements tabs and the bell in Figma 2:30 have no backing data or task yet and are not shown; host ratings are a future-scope feature and are not shown.
11. **Join request rules (interim choices in Task 06, to confirm):** a user may request again after withdrawing (Figma 14:73) but not after the creator declined (14:45 offers only “Find another ride”); a request refused because the ride is full creates nothing (14:49 “Your request wasn’t sent”); a pending request is not declined automatically when the ride fills, it waits for the creator (who can decline it) or a freed seat; the pickup and drop-off default to the ride’s own route and can be edited before requesting; the creator sees the requester’s display name, photo and labels only; notification rows are written for received, withdrawn, accepted and declined requests and shown in Task 10. “Leave ride” on the accepted screen (14:41) and the inbox Members tab belong to Task 07 and are not shown.
6. Other open items remain tracked in [USER_FLOWS.md](USER_FLOWS.md#open-productdesign-decisions) and [DATABASE_DESIGN.md](DATABASE_DESIGN.md#open-decisions-before-implementation).
