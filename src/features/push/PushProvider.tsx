import * as SecureStore from 'expo-secure-store';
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

import { useAuth } from '../auth/AuthProvider';
import {
  getDevicePushToken,
  getExpoPushToken,
  getPushPermission,
  isPushSupported,
  onPushReceived,
  onPushTapped,
  onPushTokenChange,
  openDeviceNotificationSettings,
  requestPushPermission,
  showNothingWhileOpen,
  takeLaunchTap,
  type PushPermission,
} from './pushDevice';
import type { PushRepository } from './pushRepository';
import { parsePushTap, type PushTap } from './pushTap';

/**
 * Android push notifications for the signed-in user (VROAM-16). Registers this phone when the
 * user is signed in and Android allows notifications, removes it before sign-out, keeps taps
 * until someone is signed in, and tells Home to refresh the bell when a push arrives while
 * the app is open. The app works the same without push: the inbox is the source of truth.
 */

/** SecureStore key: the user answered the one-time Home card on this phone. */
export const PUSH_PROMPT_DISMISSED_KEY = 'vroam.push.promptDismissed';

export const PUSH_UNAVAILABLE_MESSAGE =
  'Push notifications aren’t available on this phone right now. You’ll still see every update under the bell.';

export interface PushState {
  /** Android only for now. */
  supported: boolean;
  /** null until checked. */
  permission: PushPermission | null;
  /** Whether push is on for this phone on the server; null until registered. */
  enabled: boolean | null;
  busy: boolean;
  error: string | null;
}

export interface PushContextValue {
  state: PushState;
  /** Asks Android if needed, then turns push on for this phone. */
  turnOn: () => Promise<void>;
  turnOff: () => Promise<void>;
  openSettings: () => Promise<void>;
  /** Whether Home shows the one-time "Get ride updates" card. */
  promptVisible: boolean;
  dismissPrompt: () => void;
  /** A tapped push still to open (kept while signed out). */
  pendingTap: PushTap | null;
  clearPendingTap: () => void;
  /** Changes whenever the inbox may have changed (push arrived, push opened). */
  inboxVersion: number;
  noteInboxChanged: () => void;
}

const noop = () => undefined;
const noopAsync = async () => undefined;

/** Used when no PushProvider is mounted (tests, previews): push features stay hidden. */
const inertValue: PushContextValue = {
  state: { supported: false, permission: null, enabled: null, busy: false, error: null },
  turnOn: noopAsync,
  turnOff: noopAsync,
  openSettings: noopAsync,
  promptVisible: false,
  dismissPrompt: noop,
  pendingTap: null,
  clearPendingTap: noop,
  inboxVersion: 0,
  noteInboxChanged: noop,
};

const PushContext = createContext<PushContextValue | null>(null);

export interface PushProviderProps {
  /** null while signed out. */
  repository: PushRepository | null;
  userId: string | null;
  children: ReactNode;
}

export function PushProvider({ repository, userId, children }: PushProviderProps) {
  const supported = isPushSupported();
  const { registerBeforeSignOut } = useAuth();
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promptDismissed, setPromptDismissed] = useState<boolean | null>(null);
  const [pendingTap, setPendingTap] = useState<PushTap | null>(null);
  const [inboxVersion, setInboxVersion] = useState(0);
  const [registrationRun, setRegistrationRun] = useState(0);
  const tokenRef = useRef<string | null>(null);
  /** The FCM token the latest registration used; a report of the same token is ignored. */
  const deviceTokenRef = useRef<string | null>(null);
  const signingOut = useRef(false);

  const noteInboxChanged = useCallback(() => setInboxVersion((v) => v + 1), []);
  const clearPendingTap = useCallback(() => setPendingTap(null), []);

  // Listeners that work signed in or out: taps, foreground pushes, token changes.
  useEffect(() => {
    if (!supported) return undefined;
    showNothingWhileOpen();
    let active = true;
    const keepTap = (data: unknown) => {
      const tap = parsePushTap(data);
      if (tap && active) setPendingTap(tap);
    };
    takeLaunchTap().then(keepTap, () => {
      // No launch tap could be read; the app opens normally.
    });
    const unsubscribers = [
      onPushTapped(keepTap),
      onPushReceived(() => active && setInboxVersion((v) => v + 1)),
      // Android reports the token after every fetch too; registering again for that report
      // would cancel the registration in progress and fetch again, forever.
      onPushTokenChange((deviceToken) => {
        if (active && deviceToken !== deviceTokenRef.current) setRegistrationRun((n) => n + 1);
      }),
    ];
    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [supported]);

  // Permission now, and again whenever the app comes back (it may have changed in settings).
  useEffect(() => {
    if (!supported) return undefined;
    let active = true;
    const check = () => {
      getPushPermission().then(
        (p) => active && setPermission(p),
        () => active && setPermission('blocked'),
      );
    };
    check();
    const subscription = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => {
      active = false;
      subscription.remove();
    };
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    SecureStore.getItemAsync(PUSH_PROMPT_DISMISSED_KEY).then(
      (value) => setPromptDismissed(value === 'true'),
      // Unreadable storage: don't nag; push can still be turned on from Profile.
      () => setPromptDismissed(true),
    );
  }, [supported]);

  // Register this phone for the signed-in user whenever Android allows notifications.
  useEffect(() => {
    if (!supported || !repository || !userId || permission !== 'granted') return undefined;
    let active = true;
    signingOut.current = false;
    void (async () => {
      let token: string;
      try {
        const deviceToken = await getDevicePushToken();
        deviceTokenRef.current = deviceToken;
        token = await getExpoPushToken(deviceToken);
      } catch {
        // No FCM (Expo Go, a build without google-services.json, no Play services).
        if (active) setError(PUSH_UNAVAILABLE_MESSAGE);
        return;
      }
      if (!active || signingOut.current) return;
      const result = await repository.register(token);
      if (!active || signingOut.current) return;
      if (result.ok) {
        tokenRef.current = token;
        setEnabled(result.data);
        setError(null);
      } else {
        setError(result.error.message);
      }
    })();
    return () => {
      active = false;
    };
  }, [supported, repository, userId, permission, registrationRun]);

  // Signed out (or another user): forget this phone's server state.
  const [stateUserId, setStateUserId] = useState(userId);
  if (stateUserId !== userId) {
    setStateUserId(userId);
    setEnabled(null);
    setError(null);
  }
  useEffect(() => {
    tokenRef.current = null;
  }, [userId]);

  // Remove this phone from the account before the session ends.
  useEffect(() => {
    if (!supported || !repository || !registerBeforeSignOut) return undefined;
    return registerBeforeSignOut(async () => {
      const token = tokenRef.current;
      if (!token) return undefined;
      signingOut.current = true;
      const result = await repository.unregister(token);
      if (!result.ok) {
        // Still registered on the server; signing out goes ahead regardless (see NOTIFICATIONS.md).
        signingOut.current = false;
        return undefined;
      }
      tokenRef.current = null;
      return () => {
        // Sign-out failed and the user is still here: register again.
        signingOut.current = false;
        setRegistrationRun((n) => n + 1);
      };
    });
  }, [supported, repository, registerBeforeSignOut]);

  const dismissPrompt = useCallback(() => {
    setPromptDismissed(true);
    SecureStore.setItemAsync(PUSH_PROMPT_DISMISSED_KEY, 'true').catch(() => {
      // Not saved: the card may show again next launch, which is harmless.
    });
  }, []);

  const turnOn = useCallback(async () => {
    if (!supported || !repository) return;
    setBusy(true);
    setError(null);
    try {
      const current = permission === 'granted' ? permission : await requestPushPermission();
      setPermission(current);
      if (current !== 'granted') return;
      const token = tokenRef.current;
      if (!token) {
        // A new permission starts the registration effect by itself; otherwise retry it.
        if (permission === 'granted') setRegistrationRun((n) => n + 1);
        return;
      }
      const result = await repository.setEnabled(token, true);
      if (result.ok) setEnabled(result.data);
      else setError(result.error.message);
    } catch {
      setError(PUSH_UNAVAILABLE_MESSAGE);
    } finally {
      setBusy(false);
    }
  }, [supported, repository, permission]);

  const turnOff = useCallback(async () => {
    const token = tokenRef.current;
    if (!repository || !token) return;
    setBusy(true);
    setError(null);
    const result = await repository.setEnabled(token, false);
    setBusy(false);
    if (result.ok) setEnabled(result.data);
    else setError(result.error.message);
  }, [repository]);

  const value = useMemo<PushContextValue>(
    () => ({
      state: { supported, permission, enabled, busy, error },
      turnOn,
      turnOff,
      openSettings: openDeviceNotificationSettings,
      promptVisible: supported && permission === 'undetermined' && promptDismissed === false,
      dismissPrompt,
      pendingTap,
      clearPendingTap,
      inboxVersion,
      noteInboxChanged,
    }),
    [
      supported,
      permission,
      enabled,
      busy,
      error,
      turnOn,
      turnOff,
      promptDismissed,
      dismissPrompt,
      pendingTap,
      clearPendingTap,
      inboxVersion,
      noteInboxChanged,
    ],
  );

  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

export function usePush(): PushContextValue {
  return useContext(PushContext) ?? inertValue;
}

/** Context provider for tests that supply a fixed push value. */
export const PushContextProvider = PushContext.Provider;
