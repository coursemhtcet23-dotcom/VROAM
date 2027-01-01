import type { Session as SupabaseSession, SupabaseClient, User } from '@supabase/supabase-js';

import type { BackendAuth, Session, SignedInUser } from '../backend';

const readString = (source: Record<string, unknown>, key: string): string | null => {
  const value = source[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
};

/** Google's name and photo arrive in Supabase's user metadata, under either of two names. */
export function toSignedInUser(user: Pick<User, 'id' | 'email'> & Partial<User>): SignedInUser {
  const metadata = user.user_metadata ?? {};
  return {
    id: user.id,
    email: user.email ?? null,
    fullName: readString(metadata, 'full_name') ?? readString(metadata, 'name'),
    avatarUrl: readString(metadata, 'avatar_url') ?? readString(metadata, 'picture'),
  };
}

const toSession = (session: SupabaseSession | null): Session | null =>
  session ? { user: toSignedInUser(session.user) } : null;

const isNetworkError = (error: { name?: string; message?: string }): boolean =>
  error.name === 'AuthRetryableFetchError' ||
  /network request failed|failed to fetch|network error/i.test(error.message ?? '');

/** Google sign-in (PKCE) and sessions through Supabase Auth. */
export function createSupabaseAuth(client: SupabaseClient): BackendAuth {
  return {
    async restoreSession() {
      const { data, error } = await client.auth.getSession();
      // An error means an unusable stored session (e.g. revoked/expired refresh token).
      return error
        ? { session: null, expired: true }
        : { session: toSession(data.session), expired: false };
    },
    onSessionChange(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) =>
        listener(toSession(session)),
      );
      return () => data.subscription.unsubscribe();
    },
    setAutoRefresh(on) {
      void (on ? client.auth.startAutoRefresh() : client.auth.stopAutoRefresh());
    },
    async startGoogleSignIn(redirectUrl) {
      try {
        const { data, error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: redirectUrl, skipBrowserRedirect: true },
        });
        if (error || !data.url) {
          const offline = error !== null && isNetworkError(error);
          return { ok: false, reason: offline ? 'offline' : 'providerUnavailable' };
        }
        return { ok: true, url: data.url };
      } catch (error) {
        const offline = error instanceof Error && isNetworkError(error);
        return { ok: false, reason: offline ? 'offline' : 'unknown' };
      }
    },
    async finishSignIn(code) {
      try {
        const { data, error } = await client.auth.exchangeCodeForSession(code);
        if (error)
          return { ok: false, reason: isNetworkError(error) ? 'offline' : 'exchangeFailed' };
        return data.session ? { ok: true } : { ok: false, reason: 'exchangeFailed' };
      } catch (error) {
        if (!(error instanceof Error)) return { ok: false, reason: 'unknown' };
        return { ok: false, reason: isNetworkError(error) ? 'offline' : 'exchangeFailed' };
      }
    },
    async signOut() {
      try {
        const { error } = await client.auth.signOut({ scope: 'local' });
        return !error;
      } catch {
        // A thrown failure (e.g. network) is reported like a returned one; the session is kept.
        return false;
      }
    },
  };
}
