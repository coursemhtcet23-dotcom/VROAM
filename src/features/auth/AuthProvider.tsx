import type { Session, SupabaseClient } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import {
  completeSignInFromParams,
  signInWithGoogle,
  type GoogleSignInResult,
} from './googleSignIn';
import type { AuthCallbackParams } from './oauthCallback';
import { getAuthRedirectUrl } from './redirectUrl';

export type AuthState =
  | { status: 'initializing' }
  | { status: 'misconfigured'; message: string }
  | { status: 'signedOut'; notice?: string }
  | { status: 'signedIn'; session: Session };

export type SignOutResult = { ok: true } | { ok: false; message: string };

/**
 * Work to do while the session still exists, just before signing out (e.g. removing this
 * phone's push registration). May return an undo that runs if signing out then fails.
 */
export type BeforeSignOutTask = () => Promise<(() => void) | undefined>;

/** How long sign-out waits for before-sign-out tasks; they're best effort and never block. */
export const BEFORE_SIGN_OUT_TIMEOUT_MS = 3000;

export interface AuthContextValue {
  state: AuthState;
  signInWithGoogle: () => Promise<GoogleSignInResult>;
  completeSignInFromCallback: (params: AuthCallbackParams) => Promise<GoogleSignInResult>;
  signOut: () => Promise<SignOutResult>;
  /** Adds a before-sign-out task; returns a function that removes it. */
  registerBeforeSignOut?: (task: BeforeSignOutTask) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const SESSION_EXPIRED_NOTICE = 'Your session has expired. Please sign in again.';
export const SESSION_RESTORE_FAILED_NOTICE =
  'We couldn’t restore your previous session. Please sign in again.';
export const SIGN_OUT_FAILED_MESSAGE = 'Couldn’t sign out. Check your connection and try again.';

export interface AuthProviderProps {
  /** Factory so a missing configuration becomes a visible setup error, not a crash. */
  getClient: () => SupabaseClient;
  children: ReactNode;
}

type ClientSetup = { client: SupabaseClient } | { client: null; message: string };

const setUpClient = (getClient: () => SupabaseClient): ClientSetup => {
  try {
    return { client: getClient() };
  } catch (error) {
    return {
      client: null,
      message: error instanceof Error ? error.message : 'Supabase is not configured.',
    };
  }
};

export function AuthProvider({ getClient, children }: AuthProviderProps) {
  // Created once; a missing configuration becomes a visible state instead of a crash.
  const [setup] = useState(() => setUpClient(getClient));
  const client = setup.client;
  const [state, setState] = useState<AuthState>(() =>
    setup.client ? { status: 'initializing' } : { status: 'misconfigured', message: setup.message },
  );

  useEffect(() => {
    if (!client) return undefined;
    const supabase = client;
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          // An unusable stored session (e.g. revoked/expired refresh token).
          setState({ status: 'signedOut', notice: SESSION_EXPIRED_NOTICE });
          return;
        }
        setState(
          data.session ? { status: 'signedIn', session: data.session } : { status: 'signedOut' },
        );
      })
      .catch(() => {
        // Restoring failed outright (e.g. unreadable secure storage). Never leave the user on
        // the splash: fall back to sign-in with an explanation.
        if (active) setState({ status: 'signedOut', notice: SESSION_RESTORE_FAILED_NOTICE });
      });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setState((previous) => {
        if (session) return { status: 'signedIn', session };
        // Keep an existing notice (e.g. session expired) when already signed out.
        return previous.status === 'signedOut' ? previous : { status: 'signedOut' };
      });
    });

    // Refresh tokens only while the app is in the foreground (Supabase React Native guidance).
    const syncRefresh = (appState: string | null | undefined) => {
      if (appState === 'active') void supabase.auth.startAutoRefresh();
      else void supabase.auth.stopAutoRefresh();
    };
    syncRefresh(AppState.currentState);
    const appStateSubscription = AppState.addEventListener('change', syncRefresh);

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
      appStateSubscription.remove();
      void supabase.auth.stopAutoRefresh();
    };
  }, [client]);

  const startGoogleSignIn = useCallback(async (): Promise<GoogleSignInResult> => {
    if (!client) return { kind: 'failed', reason: 'providerUnavailable' };
    return signInWithGoogle({
      auth: client.auth,
      redirectUrl: getAuthRedirectUrl(),
      openAuthSession: (url, redirectUrl) => WebBrowser.openAuthSessionAsync(url, redirectUrl),
    });
  }, [client]);

  const completeSignInFromCallback = useCallback(
    async (params: AuthCallbackParams): Promise<GoogleSignInResult> => {
      if (!client) return { kind: 'failed', reason: 'providerUnavailable' };
      return completeSignInFromParams(client.auth, params);
    },
    [client],
  );

  const beforeSignOutTasks = useRef(new Set<BeforeSignOutTask>());
  const registerBeforeSignOut = useCallback((task: BeforeSignOutTask) => {
    beforeSignOutTasks.current.add(task);
    return () => {
      beforeSignOutTasks.current.delete(task);
    };
  }, []);

  const signOut = useCallback(async (): Promise<SignOutResult> => {
    if (!client) return { ok: false, message: 'Supabase is not configured.' };
    const undos = await runBeforeSignOutTasks([...beforeSignOutTasks.current]);
    const result = await (async (): Promise<SignOutResult> => {
      try {
        const { error } = await client.auth.signOut({ scope: 'local' });
        return error ? { ok: false, message: SIGN_OUT_FAILED_MESSAGE } : { ok: true };
      } catch {
        // A thrown failure (e.g. network) is reported like a returned one; the session is kept.
        return { ok: false, message: SIGN_OUT_FAILED_MESSAGE };
      }
    })();
    if (!result.ok) undos.forEach((undo) => undo());
    return result;
  }, [client]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signInWithGoogle: startGoogleSignIn,
      completeSignInFromCallback,
      signOut,
      registerBeforeSignOut,
    }),
    [state, startGoogleSignIn, completeSignInFromCallback, signOut, registerBeforeSignOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Runs before-sign-out tasks together, waiting at most BEFORE_SIGN_OUT_TIMEOUT_MS. A task that
 * fails or is too slow is skipped: signing out must always stay possible (e.g. offline).
 */
async function runBeforeSignOutTasks(tasks: BeforeSignOutTask[]): Promise<(() => void)[]> {
  if (tasks.length === 0) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), BEFORE_SIGN_OUT_TIMEOUT_MS);
  });
  const settled = await Promise.race([Promise.allSettled(tasks.map((task) => task())), timeout]);
  clearTimeout(timer);
  if (settled === 'timeout') return [];
  return settled.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []));
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

/** Context provider for tests and previews that supply a fixed auth value. */
export const AuthContextProvider = AuthContext.Provider;
