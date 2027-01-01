import type { BackendAuth } from '../../platform/backend';
import { parseAuthCallbackUrl, type AuthCallbackParams } from './oauthCallback';

export type SignInFailureReason =
  'offline' | 'denied' | 'missingCallback' | 'exchangeFailed' | 'providerUnavailable' | 'unknown';

/**
 * Outcome of a sign-in attempt. `completed` only means the code exchange succeeded; the UI
 * treats the user as signed in solely from the backend's session state.
 */
export type GoogleSignInResult =
  { kind: 'completed' } | { kind: 'cancelled' } | { kind: 'failed'; reason: SignInFailureReason };

export type AuthSessionResult = { type: 'success'; url: string } | { type: string };

export interface GoogleSignInDeps {
  auth: Pick<BackendAuth, 'startGoogleSignIn' | 'finishSignIn'>;
  openAuthSession: (url: string, redirectUrl: string) => Promise<AuthSessionResult>;
  redirectUrl: string;
}

export const signInFailureMessages: Record<SignInFailureReason, string> = {
  offline: 'You seem to be offline. Check your connection and try again.',
  denied: 'Google sign-in was not allowed. Approve access to continue with VROAM.',
  missingCallback: 'Google didn’t return sign-in details. Please try again.',
  exchangeFailed: 'We couldn’t finish signing you in. Please try again.',
  providerUnavailable: 'Google sign-in isn’t available right now. Please try again later.',
  unknown: 'Something went wrong while signing in. Please try again.',
};

const fromCallbackError = (params: Extract<AuthCallbackParams, { kind: 'error' }>) =>
  params.error === 'access_denied' ? 'denied' : 'providerUnavailable';

const isSuccess = (result: AuthSessionResult): result is { type: 'success'; url: string } =>
  result.type === 'success' && 'url' in result && typeof result.url === 'string';

// The same code can reach the app twice (auth-session result and the deep link). Share one
// exchange per code so the second arrival doesn't fail on an already-used code.
const inFlightExchanges = new Map<string, Promise<GoogleSignInResult>>();

export async function completeSignInFromParams(
  auth: GoogleSignInDeps['auth'],
  params: AuthCallbackParams,
): Promise<GoogleSignInResult> {
  if (params.kind === 'error') return { kind: 'failed', reason: fromCallbackError(params) };
  if (params.kind === 'missing') return { kind: 'failed', reason: 'missingCallback' };

  const existing = inFlightExchanges.get(params.code);
  if (existing) return existing;

  const exchange = (async (): Promise<GoogleSignInResult> => {
    const result = await auth.finishSignIn(params.code);
    return result.ok ? { kind: 'completed' } : { kind: 'failed', reason: result.reason };
  })();
  inFlightExchanges.set(params.code, exchange);
  return exchange;
}

export function completeSignInFromUrl(auth: GoogleSignInDeps['auth'], url: string) {
  return completeSignInFromParams(auth, parseAuthCallbackUrl(url));
}

/** Google sign-in (OAuth with PKCE) through the system browser auth session. */
export async function signInWithGoogle({
  auth,
  openAuthSession,
  redirectUrl,
}: GoogleSignInDeps): Promise<GoogleSignInResult> {
  const start = await auth.startGoogleSignIn(redirectUrl);
  if (!start.ok) return { kind: 'failed', reason: start.reason };

  let result: AuthSessionResult;
  try {
    result = await openAuthSession(start.url, redirectUrl);
  } catch {
    return { kind: 'failed', reason: 'unknown' };
  }

  // cancel / dismiss / opened without a redirect: the user backed out.
  if (!isSuccess(result)) return { kind: 'cancelled' };
  return completeSignInFromUrl(auth, result.url);
}
