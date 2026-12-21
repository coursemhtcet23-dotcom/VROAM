import * as Linking from 'expo-linking';

import { AUTH_CALLBACK_PATH } from '../../navigation/linkingConfig';

/**
 * Where Supabase sends the browser after Google sign-in. In Expo Go this is an
 * `exp://…/--/auth/callback` address that changes with the network or tunnel; in builds it
 * is `vroam://auth/callback`. It must be listed in Supabase → Authentication → Redirect URLs,
 * otherwise Supabase falls back to its Site URL and the app never receives the result.
 */
export function getAuthRedirectUrl(): string {
  return Linking.createURL(AUTH_CALLBACK_PATH);
}
