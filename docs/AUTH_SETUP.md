# Google Sign-in Setup (Supabase Auth)

VROAM's only sign-in method is Google through Supabase Auth (PKCE flow). This guide uses placeholders only; never commit real values.

## 1. Google Cloud OAuth client

1. In Google Cloud Console → **APIs & Services → OAuth consent screen**, configure the app (name VROAM, support email, scopes `openid`, `email`, `profile`).
2. **Credentials → Create credentials → OAuth client ID → Web application.**
3. Add the Supabase callback as an **Authorized redirect URI**:
   `https://<your-project-ref>.supabase.co/auth/v1/callback`
4. Keep the generated **client ID** and **client secret** for the next step. The secret goes **only** into the Supabase dashboard, never into the app, `.env*` files, or the repository.

## 2. Supabase dashboard

1. **Authentication → Sign In / Providers → Google**: enable it and paste the client ID and client secret.
2. Turn **off** the Email provider (Supabase enables it by default) and keep phone and magic-link providers disabled, so accounts can only be created through Google (MVP rule).
3. **Authentication → URL Configuration → Redirect URLs**: add every URL the app returns to:
   - `vroam://auth/callback` (development and production builds)
   - Expo Go during development: `exp://<dev-server-host>/--/auth/callback`, for example `exp://<your-lan-ip>:8081/--/auth/callback` or, with a tunnel, `exp://<random>.exp.direct/--/auth/callback`. The app builds this from the dev server address (`src/features/auth/redirectUrl.ts`) because `Linking.createURL` can return `vroam://` inside Expo Go, which Expo Go cannot open. The address changes with your network or tunnel, so use the wildcard `exp://**` for development only.
4. **Site URL**: set it to `vroam://auth/callback` instead of the default `http://localhost:3000`. Supabase sends the browser to the Site URL whenever a redirect URL isn't allowed; with the default, the phone shows "localhost refused to connect".

## 3. App environment

Copy `.env.example` to `.env.local` (git-ignored) and set:

```sh
EXPO_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-or-anon-key>
```

The publishable key is not a secret, but Row Level Security is mandatory. **Never** add the service-role key. Restart Expo with `--clear` after changing env values.

## 4. Database

Apply Liquibase changelogs `liquibase/changelog/002-auth-onboarding.sql` and `003-fix-upi-format-check.sql` (see [liquibase/README.md](../liquibase/README.md)). It adds owner-only RLS policies, column-limited grants, the UPI format check, and the `upsert_my_profile`, `set_my_upi_id` and `complete_my_onboarding` functions the app calls. `003` replaces the UPI format constraint, because PostgreSQL rejects the `{2,256}` bound used in `002`. Without `002`, profile setup fails because the initial schema allows no client access; without `003`, saving a UPI ID fails with "invalid regular expression: invalid repetition count(s)".

## How the flow works

1. **Continue with Google** calls `supabase.auth.signInWithOAuth({ provider: 'google', redirectTo, skipBrowserRedirect: true })` and opens the URL with `WebBrowser.openAuthSessionAsync`.
2. Google returns to Supabase, which redirects to `vroam://auth/callback?code=…`. The app exchanges the code with `exchangeCodeForSession`. If the redirect arrives as a deep link, the `AuthCallback` route performs the same exchange, de-duplicated.
3. The session is stored in the device keychain/keystore (`expo-secure-store`, chunked because sessions exceed SecureStore's ~2 KB guidance) and refreshed while the app is in the foreground.
4. The app is signed in **only** when Supabase reports a session. It then loads the user's own profile:
   - onboarding unfinished → **Profile setup** (name prefilled from Google, email read-only from Google, phone number and UPI ID required since VROAM-25, format-checked only and never shown as verified; anything already saved is filled in)
   - → **Communities** hand-off (Task 03) → **All done!**, which records completion → **Home**
5. **Sign out** (Profile tab) clears the stored session after confirmation.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| "VROAM isn't configured" screen | `.env.local` missing or Expo not restarted with `--clear` |
| Browser shows a Supabase "redirect URL not allowed" error, or lands on `localhost:3000` | The app's redirect URL isn't in Supabase **Redirect URLs** (Supabase fell back to the Site URL) |
| Google keeps loading after an account is chosen in Expo Go | The redirect used `vroam://`, which Expo Go can't open; make sure you're on a build that includes `redirectUrl.ts` |
| Returning to the app before choosing an account shows "Sign-in was cancelled" | Expected on Android: leaving the browser counts as closing it |
| Saving a UPI ID fails with a generic error | Changelog `003` not applied |
| "Google sign-in isn't available right now" | Google provider disabled, or the client ID/secret is wrong |
| Profile save fails with a permission error | Changelog 002 not applied to the database |
| Expo Go: "Failed to download remote update" | Phone can't reach the dev server; use `npx expo start --tunnel ngrok` (see README) |
