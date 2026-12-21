import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';

import { APP_SCHEME, AUTH_CALLBACK_PATH } from '../../navigation/linkingConfig';

/**
 * Base deep-link URL for the running app.
 *
 * Expo Go can only open `exp://` links, but `Linking.createURL` can return the app's custom
 * `vroam://` scheme there. A `vroam://` redirect then has no app to open it, and Google
 * sign-in hangs after an account is chosen. In Expo Go we therefore build the
 * `exp://<dev-server>/--/` URL from the dev server address; elsewhere `vroam://` is correct.
 */
export function getAppBaseUrl(): string {
  if (isRunningInExpoGo()) {
    const host = devServerHost(Constants.expoConfig?.hostUri);
    if (host) return `exp://${host}/--/`;
  }
  return Linking.createURL('/');
}

/**
 * Reduces Expo Go's hostUri to just `host[:port]`. When Expo Go is opened from a deep link
 * (e.g. the OAuth return `exp://host/--/auth/callback?code=…`), hostUri can carry that path
 * and query; reusing it would produce a redirect URL Supabase rejects (falling back to the
 * Site URL, e.g. localhost:3000).
 */
export function devServerHost(hostUri: string | undefined): string | null {
  if (!hostUri) return null;
  const host = hostUri
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split(/[/?#]/)[0]
    ?.trim();
  return host ? host : null;
}

/**
 * Where Supabase returns the browser after Google sign-in. It must be listed in
 * Supabase → Authentication → Redirect URLs (`exp://**` covers Expo Go in development,
 * `vroam://auth/callback` covers builds).
 */
export function getAuthRedirectUrl(): string {
  const base = getAppBaseUrl();
  return base.startsWith(`${APP_SCHEME}:`)
    ? `${APP_SCHEME}://${AUTH_CALLBACK_PATH}`
    : `${base}${AUTH_CALLBACK_PATH}`;
}
