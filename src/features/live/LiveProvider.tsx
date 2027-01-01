import { NavigationContext } from '@react-navigation/native';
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
import { AppState, type AppStateStatus } from 'react-native';

import type { LiveRepository, LiveViewingKind } from './liveRepository';
import type { LiveSignal } from './liveSignals';
import type { ChannelConnection } from '../../platform/backend';

/** A signal, or 'resume': the connection came back, so anything open reloads. */
export type LiveEvent = LiveSignal | { kind: 'resume' };

export type LiveConnection = 'off' | ChannelConnection;

/** How often an open screen tells the database it is still open (it forgets after 2 minutes). */
export const LIVE_VIEWING_HEARTBEAT_MS = 60_000;
/** Signals arriving within this time cause one reload. */
export const LIVE_RELOAD_DELAY_MS = 400;

export interface LiveContextValue {
  connection: LiveConnection;
  /** Called for every signal and every reconnect; returns the function that stops it. */
  addListener(listener: (event: LiveEvent) => void): () => void;
  /** Heartbeats for an open screen until the returned function is called. */
  startViewing(kind: LiveViewingKind, targetId: string): () => void;
}

const inert: LiveContextValue = {
  connection: 'off',
  addListener: () => () => undefined,
  startViewing: () => () => undefined,
};

const LiveContext = createContext<LiveContextValue>(inert);

export interface LiveProviderProps {
  /** Null while signed out: nothing connects. */
  repository: LiveRepository | null;
  userId: string | null;
  children: ReactNode;
}

/**
 * Live updates while the app is open (VROAM-25). Listens on the person's own channel (shared
 * with the ride chat) only while the app is in the foreground, closes it in the background and
 * on sign-out, and tells listeners to reload after every reconnect. Open screens send a
 * heartbeat so the database signals them; nothing here holds ride data.
 */
export function LiveProvider({ repository, userId, children }: LiveProviderProps) {
  const [channelState, setChannelState] = useState<ChannelConnection>('connecting');
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');
  const listeners = useRef(new Set<(event: LiveEvent) => void>());
  const viewing = useRef(new Map<string, number>());

  const emit = useCallback((event: LiveEvent) => {
    for (const listener of [...listeners.current]) listener(event);
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      // Only the background closes the connection (not a brief 'inactive').
      setAppActive(next !== 'background');
    });
    return () => subscription.remove();
  }, []);

  const connected = repository !== null && userId !== null && appActive;
  const connection: LiveConnection = connected ? channelState : 'off';
  useEffect(() => {
    if (!connected || !repository || !userId) return undefined;
    let last: ChannelConnection | null = null;
    const subscription = repository.subscribe(userId, emit, (state) => {
      setChannelState(state);
      // Joined or rejoined: whatever changed while disconnected is loaded now.
      if (state === 'live' && last !== 'live') emit({ kind: 'resume' });
      last = state;
    });
    return () => {
      subscription.close();
      setChannelState('connecting');
    };
  }, [connected, repository, userId, emit]);

  // One heartbeat per open screen key, however many screens share it, only while connected.
  useEffect(() => {
    if (!connected || !repository) return undefined;
    const beat = () => {
      for (const key of viewing.current.keys()) {
        const [kind, id] = splitKey(key);
        void repository.setViewing(kind, id, true);
      }
    };
    const timer = setInterval(beat, LIVE_VIEWING_HEARTBEAT_MS);
    beat();
    const open = viewing.current;
    return () => {
      clearInterval(timer);
      for (const key of open.keys()) {
        const [kind, id] = splitKey(key);
        void repository.setViewing(kind, id, false);
      }
    };
  }, [connected, repository]);

  const connectedRef = useRef(connected);
  useEffect(() => {
    connectedRef.current = connected;
  });

  const addListener = useCallback((listener: (event: LiveEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const startViewing = useCallback(
    (kind: LiveViewingKind, targetId: string) => {
      if (!repository) return () => undefined;
      const key = `${kind}:${targetId}`;
      const count = viewing.current.get(key) ?? 0;
      viewing.current.set(key, count + 1);
      if (count === 0 && connectedRef.current) void repository.setViewing(kind, targetId, true);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        const left = (viewing.current.get(key) ?? 1) - 1;
        if (left > 0) {
          viewing.current.set(key, left);
          return;
        }
        viewing.current.delete(key);
        if (connectedRef.current) void repository.setViewing(kind, targetId, false);
      };
    },
    [repository],
  );

  // The functions stay the same across connection changes, so screens don't re-register.
  const value = useMemo<LiveContextValue>(
    () => (repository && userId ? { connection, addListener, startViewing } : inert),
    [repository, userId, connection, addListener, startViewing],
  );

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

function splitKey(key: string): [LiveViewingKind, string] {
  const index = key.indexOf(':');
  return [key.slice(0, index) === 'feed' ? 'feed' : 'ride', key.slice(index + 1)];
}

export function useLive(): LiveContextValue {
  return useContext(LiveContext);
}

/** For tests: provides a hand-made live value. */
export const LiveContextProvider = LiveContext.Provider;

/** What an open screen shows, so it reloads when that changes. */
export interface LiveTopics {
  /** A ride's screen: reloads on that ride's signals and on any new notification. */
  rideId?: string;
  /** A community's ride list. */
  communityId?: string;
  /** The bell or inbox: reloads on new notifications. */
  notifications?: boolean;
  /** The person's own rides list: reloads when any of their rides changes. */
  anyRide?: boolean;
}

/** Whether the screen is focused; true outside a navigator (for example in a hook test). */
function useScreenFocused(): boolean {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    if (!navigation) return undefined;
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);
  return focused;
}

function matches(event: LiveEvent, topics: LiveTopics): boolean {
  switch (event.kind) {
    case 'resume':
      return true;
    case 'ride':
      return topics.rideId === event.rideId || topics.anyRide === true;
    case 'feed':
      return topics.communityId === event.communityId;
    case 'notification':
      // A notification may be about losing access (removed, declined, cancelled), which
      // arrives as the person's own notification rather than a ride signal.
      return (
        topics.rideId !== undefined || topics.notifications === true || topics.anyRide === true
      );
    case 'chat':
      return false;
  }
}

/**
 * Reloads a focused screen when what it shows changes (VROAM-25): signals within a short time
 * cause one reload, and the screen also reloads after a reconnect. The reload should keep what
 * is on screen (typed text, scroll position, open sheets) and keep the last good data if it
 * fails. Without a connection, screens still load on focus as before.
 */
export function useLiveRefresh(topics: LiveTopics, refresh: () => void): void {
  const { addListener, startViewing } = useLive();
  const focused = useScreenFocused();
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  const { rideId, communityId, notifications, anyRide } = topics;

  useEffect(() => {
    if (!focused) return undefined;
    const watched: LiveTopics = { rideId, communityId, notifications, anyRide };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const removeListener = addListener((event) => {
      if (!matches(event, watched) || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        refreshRef.current();
      }, LIVE_RELOAD_DELAY_MS);
    });
    const stops = [
      rideId ? startViewing('ride', rideId) : null,
      communityId ? startViewing('feed', communityId) : null,
    ];
    return () => {
      removeListener();
      if (timer !== null) clearTimeout(timer);
      for (const stop of stops) stop?.();
    };
  }, [focused, addListener, startViewing, rideId, communityId, notifications, anyRide]);
}
