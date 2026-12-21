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
    const hostUri = Constants.expoConfig?.hostUri?.replace(/\/+$/, '');
    if (hostUri) return `exp://${hostUri}/--/`;
  }
  return Linking.createURL('/');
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
