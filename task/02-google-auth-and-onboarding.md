# Task 02 — Google Authentication and Onboarding

**Depends on:** Tasks 00–01  
**Figma:** [Google sign-in](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-6), [Sign-in failed](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=14-13), [Profile setup](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-10), [UPI setup](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-14), [Onboarding complete](https://www.figma.com/design/OHLEqr1McsbTUaWoXcofv3/SaathRide-%C2%B7-MVP?node-id=2-22)  
**Deliverable:** Google OAuth through Supabase Auth and safe profile completion.

## Claude prompt

Implement the approved MVP authentication flow with Supabase Auth Google OAuth. Before coding, inspect Supabase client versions/config already present and current Expo deep-link setup. Use the maintained Supabase Expo approach compatible with the project's Expo SDK; configure secure session persistence for native apps and a registered VROAM callback/deep link. Never expose a client secret. Do not add email/password, SMS OTP, or email OTP.

Build the Figma flow: welcome/sign-in → Google authorization → profile details → optional UPI details → community selection handoff (implemented in Task 03) → completion/home. Handle cancellation, denied permissions, offline errors, expired sessions, missing callback data, and retry. Never render success if no valid Supabase session exists. Fetch display name, email and avatar from Auth metadata as prefilled values, but allow display-name completion/edit. Create or update `profiles` and `user_private_details` using a secure approach that respects RLS. If a database trigger/policy is required, add a new Liquibase changeset with explicit rollback; do not edit the applied initial migration.

Phone number is collected after Google sign-in and is not verified by default. Email comes from Supabase Auth; do not create an unsynchronized email duplicate. UPI ID is optional until the user needs to receive a ride reimbursement. Apply the basic format-only input check documented in [`docs/UPI_VALIDATION.md`](../docs/UPI_VALIDATION.md): trim surrounding whitespace, validate the entire value on the authoritative backend write path, and optionally mirror it in the client for immediate feedback. This check is free and requires no external validation API, but it does not prove that the VPA exists, is active, belongs to the user, or can receive funds. Never describe a format-passing ID as verified; keep `upi_verified_at` null unless a real verification mechanism has been approved and implemented. Keep phone and UPI private; no other community user should read them through ordinary profile queries.

Document provider setup steps for the developer (Google OAuth provider, redirect URL allow-list, Supabase URL/key env vars) using placeholders only. Test logout, app relaunch/session restoration, onboarding resume after interruption, and auth failure.

## Acceptance criteria

- Only Google via Supabase Auth can sign in; no OTP/password fallback is added.
- Session persists securely and logout clears it; valid session routes to the correct onboarding stage or Home.
- Profile is keyed by `auth.users.id`; repeated sign-in is idempotent and does not create duplicate profiles.
- Phone is explicitly unverified; UPI input is optionally format-checked only, and `upi_verified_at` remains null without real verification.
- Invalid UPI shape is rejected by backend writes; validation does not call an external API or claim account ownership/receive capability.
- Private phone/UPI are not returned to unrelated users; all database changes include RLS-safe policy/transaction rationale and new Liquibase migration if needed.
- Errors/retries are visible and recoverable; no broad catch or success-shaped fallback.

## Verification

Automated tests mock OAuth cancellation, error, success/session, profile write retry and existing profile. Test UPI format cases and backend rejection of invalid values; verify format validation never sets `upi_verified_at`. Add Supabase integration tests for profile owner access and another user's denied private-details access. Do not use real credentials in tests or commit files.