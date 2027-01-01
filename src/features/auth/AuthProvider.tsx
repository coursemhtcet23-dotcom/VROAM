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

import type { Backend, BackendAuth, Session } from '../../platform/backend';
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
const NOT_CONFIGURED_MESSAGE = 'Supabase is not configured.';
export const SIGN_OUT_FAILED_MESSAGE = 'Couldn’t sign out. Check your connection and try again.';

export interface AuthProviderProps {
  /** Factory so a missing configuration becomes a visible setup error, not a crash. */
  getBackend: () => Pick<Backend, 'auth'>;
  children: ReactNode;
}

type AuthSetup = { auth: BackendAuth } | { auth: null; message: string };

const setUpAuth = (getBackend: AuthProviderProps['getBackend']): AuthSetup => {
  try {
    return { auth: getBackend().auth };
  } catch (error) {
    return {
      auth: null,
      message: error instanceof Error ? error.message : NOT_CONFIGURED_MESSAGE,
    };
  }
};

export function AuthProvider({ getBackend, children }: AuthProviderProps) {
  // Created once; a missing configuration becomes a visible state instead of a crash.
  const [setup] = useState(() => setUpAuth(getBackend));
  const auth = setup.auth;
  const [state, setState] = useState<AuthState>(() =>
    setup.auth ? { status: 'initializing' } : { status: 'misconfigured', message: setup.message },
  );

  useEffect(() => {
    if (!auth) return undefined;
    let active = true;
    auth
      .restoreSession()
      .then(({ session, expired }) => {
        if (!active) return;
        if (expired) {
          setState({ status: 'signedOut', notice: SESSION_EXPIRED_NOTICE });
          return;
        }
        setState(session ? { status: 'signedIn', session } : { status: 'signedOut' });
      })
      .catch(() => {
        // Restoring failed outright (e.g. unreadable secure storage). Never leave the user on
        // the splash: fall back to sign-in with an explanation.
        if (active) setState({ status: 'signedOut', notice: SESSION_RESTORE_FAILED_NOTICE });
      });

    const stopListening = auth.onSessionChange((session) => {
      if (!active) return;
      setState((previous) => {
        if (session) return { status: 'signedIn', session };
        // Keep an existing notice (e.g. session expired) when already signed out.
        return previous.status === 'signedOut' ? previous : { status: 'signedOut' };
      });
    });

    // Keep the session fresh only while the app is in the foreground.
    const syncRefresh = (appState: string | null | undefined) =>
      auth.setAutoRefresh(appState === 'active');
    syncRefresh(AppState.currentState);
    const appStateSubscription = AppState.addEventListener('change', syncRefresh);

    return () => {
      active = false;
      stopListening();
      appStateSubscription.remove();
      auth.setAutoRefresh(false);
    };
  }, [auth]);

  const startGoogleSignIn = useCallback(async (): Promise<GoogleSignInResult> => {
    if (!auth) return { kind: 'failed', reason: 'providerUnavailable' };
    return signInWithGoogle({
      auth,
      redirectUrl: getAuthRedirectUrl(),
      openAuthSession: (url, redirectUrl) => WebBrowser.openAuthSessionAsync(url, redirectUrl),
    });
  }, [auth]);

  const completeSignInFromCallback = useCallback(
    async (params: AuthCallbackParams): Promise<GoogleSignInResult> => {
      if (!auth) return { kind: 'failed', reason: 'providerUnavailable' };
      return completeSignInFromParams(auth, params);
    },
    [auth],
  );

  const beforeSignOutTasks = useRef(new Set<BeforeSignOutTask>());
  const registerBeforeSignOut = useCallback((task: BeforeSignOutTask) => {
    beforeSignOutTasks.current.add(task);
    return () => {
      beforeSignOutTasks.current.delete(task);
    };
  }, []);

  const signOut = useCallback(async (): Promise<SignOutResult> => {
    if (!auth) return { ok: false, message: NOT_CONFIGURED_MESSAGE };
    const undos = await runBeforeSignOutTasks([...beforeSignOutTasks.current]);
    if (await auth.signOut()) return { ok: true };
    undos.forEach((undo) => undo());
    return { ok: false, message: SIGN_OUT_FAILED_MESSAGE };
  }, [auth]);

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
