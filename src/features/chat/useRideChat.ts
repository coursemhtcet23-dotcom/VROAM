import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { newRequestKey } from '../rides/requestKey';
import { useChatRepository } from './ChatProvider';
import {
  chatError,
  type ChatConnection,
  type ChatError,
  type ChatReportTarget,
  type ChatRepository,
} from './chatRepository';
import {
  mergeMessages,
  RIDE_MESSAGE_PAGE,
  validateMessage,
  type RideChatSignal,
  type RideChatSummary,
  type RideMessage,
} from './rideChat';

/** A message the viewer wrote that the database hasn't confirmed yet. */
export interface OutgoingMessage {
  clientId: string;
  body: string;
  status: 'sending' | 'failed';
  error: ChatError | null;
}

type OpenSummary = Extract<RideChatSummary, { canRead: true }>;

export type RideChatState =
  | { phase: 'loading' }
  | { phase: 'error'; error: ChatError }
  /** No access, or it was lost while the chat was open: nothing is kept on screen. */
  | { phase: 'noAccess' }
  | {
      phase: 'ready';
      summary: OpenSummary;
      messages: RideMessage[];
      outgoing: OutgoingMessage[];
      hasOlder: boolean;
      loadingOlder: boolean;
      /** The last refresh failed (for example offline); what is shown may be out of date. */
      syncError: ChatError | null;
      connection: ChatConnection;
    };

export interface RideChat {
  state: RideChatState;
  /** Sends a new message; returns what to fix instead when the text can't be sent. */
  send(text: string): string | null;
  /** Sends a failed message again with the same id, so it is never stored twice. */
  retry(clientId: string): void;
  discard(clientId: string): void;
  loadOlder(): void;
  reload(): void;
  /** Accepts the current chat rules. Resolves to an error, or null when done. */
  acceptTerms(): Promise<ChatError | null>;
  setMuted(muted: boolean): Promise<ChatError | null>;
  /** Blocks or unblocks a person; what is shown is fetched again either way. */
  setBlocked(userId: string, blocked: boolean): Promise<ChatError | null>;
  report(target: ChatReportTarget): Promise<ChatError | null>;
}

const MAX_CATCH_UP_PAGES = 10;
/** The viewing heartbeat; the database treats a chat as open for 45 seconds after one. */
export const VIEWING_HEARTBEAT_MS = 30_000;

type ReadyState = Extract<RideChatState, { phase: 'ready' }>;

/** Shows messages, dropping unsent copies the database now has (their reply was lost). */
function withMessages(ready: ReadyState, incoming: RideMessage[]): ReadyState {
  const delivered = new Set(
    incoming.map((m) => m.clientMessageId).filter((id): id is string => id !== null),
  );
  return {
    ...ready,
    messages: mergeMessages(ready.messages, incoming),
    outgoing: delivered.size
      ? ready.outgoing.filter((o) => !delivered.has(o.clientId))
      : ready.outgoing,
  };
}

/**
 * One ride's chat while its screen is open (VROAM-21). Loads the latest page, listens on the
 * viewer's own live-update channel while the screen is focused and the app is in the
 * foreground (closing it otherwise), and catches up after every signal and reconnect. Any
 * "no access" answer clears the messages from memory at once. Nothing is stored on the device.
 */
export function useRideChat(rideId: string, userId: string | null, focused: boolean): RideChat {
  const repository = useChatRepository();
  const [state, setState] = useState<RideChatState>({ phase: 'loading' });
  const [appActive, setAppActive] = useState(AppState.currentState !== 'background');
  const [loadTick, setLoadTick] = useState(0);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const mounted = useRef(true);
  const catchingUp = useRef<{ again: boolean } | null>(null);
  const markedSeq = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const update = useCallback((fn: (ready: ReadyState) => RideChatState) => {
    if (!mounted.current) return;
    setState((current) => (current.phase === 'ready' ? fn(current) : current));
  }, []);

  const loseAccess = useCallback(() => {
    if (mounted.current) setState({ phase: 'noAccess' });
  }, []);

  const refreshSummary = useCallback(
    async (repo: ChatRepository) => {
      const response = await repo.getSummary(rideId);
      if (!response.ok) {
        if (response.error.kind === 'noAccess') loseAccess();
        else update((ready) => ({ ...ready, syncError: response.error }));
        return;
      }
      if (!response.data.canRead) {
        loseAccess();
        return;
      }
      const summary = response.data;
      update((ready) => ({ ...ready, summary }));
    },
    [rideId, loseAccess, update],
  );

  /**
   * Fetches messages after the latest one shown, or with `everything`, every message from the
   * oldest one shown (after staff hide a message or the viewer blocks someone, so shown
   * messages change state).
   */
  const catchUp = useCallback(
    async (repo: ChatRepository, everything = false) => {
      if (catchingUp.current) {
        catchingUp.current.again = true;
        return;
      }
      catchingUp.current = { again: false };
      try {
        const current = stateRef.current;
        if (current.phase !== 'ready') return;
        let after = everything
          ? Math.max((current.messages[0]?.seq ?? 1) - 1, 0)
          : (current.messages.at(-1)?.seq ?? 0);
        for (let page = 0; page < MAX_CATCH_UP_PAGES && mounted.current; page += 1) {
          const response = await repo.listMessages(rideId, { after });
          if (!response.ok) {
            if (response.error.kind === 'noAccess') loseAccess();
            else update((ready) => ({ ...ready, syncError: response.error }));
            return;
          }
          const incoming = response.data;
          update((ready) => ({ ...withMessages(ready, incoming), syncError: null }));
          after = Math.max(after, incoming.at(-1)?.seq ?? 0);
          if (incoming.length < RIDE_MESSAGE_PAGE && !catchingUp.current.again) return;
          catchingUp.current.again = false;
        }
      } finally {
        catchingUp.current = null;
      }
    },
    [rideId, loseAccess, update],
  );

  // First load (and Try again).
  useEffect(() => {
    if (!repository) return undefined;
    let live = true;
    void Promise.all([repository.getSummary(rideId), repository.listMessages(rideId)]).then(
      ([summary, page]) => {
        if (!live || !mounted.current) return;
        if (
          (!summary.ok && summary.error.kind === 'noAccess') ||
          (summary.ok && !summary.data.canRead) ||
          (!page.ok && page.error.kind === 'noAccess')
        ) {
          setState({ phase: 'noAccess' });
          return;
        }
        if (!summary.ok || !page.ok || !summary.data.canRead) {
          setState({
            phase: 'error',
            error: !summary.ok ? summary.error : !page.ok ? page.error : chatError('unknown'),
          });
          return;
        }
        const messages = page.data;
        setState({
          phase: 'ready',
          summary: summary.data,
          messages,
          outgoing: [],
          hasOlder: messages.length === RIDE_MESSAGE_PAGE && (messages[0]?.seq ?? 1) > 1,
          loadingOlder: false,
          syncError: null,
          connection: 'connecting',
        });
      },
    );
    return () => {
      live = false;
    };
  }, [repository, rideId, loadTick]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      // Only the background closes the connection (not iOS's brief 'inactive').
      setAppActive(next !== 'background');
    });
    return () => subscription.remove();
  }, []);

  // Live updates only while the screen is visible: the channel (and, with no other channel,
  // the connection) closes when the screen loses focus, the app goes to the background or
  // the screen closes.
  const ready = state.phase === 'ready';
  const listening = ready && focused && appActive && repository !== null && userId !== null;
  useEffect(() => {
    if (!listening || !repository || !userId) return undefined;
    const onSignal = (signal: RideChatSignal) => {
      if (signal.rideId !== rideId) return;
      if (signal.event === 'message') {
        const latest =
          stateRef.current.phase === 'ready' ? (stateRef.current.messages.at(-1)?.seq ?? 0) : 0;
        if (signal.seq > latest) void catchUp(repository);
        return;
      }
      void refreshSummary(repository);
      if (signal.event === 'access') void catchUp(repository);
      if (signal.event === 'refresh') void catchUp(repository, true);
    };
    const subscription = repository.subscribe(userId, onSignal, (connection) => {
      update((current) => ({ ...current, connection }));
      // Joined or rejoined: anything sent while disconnected is fetched now.
      if (connection === 'live') {
        void catchUp(repository);
        void refreshSummary(repository);
      }
    });
    return () => subscription.close();
  }, [listening, repository, userId, rideId, catchUp, refreshSummary, update]);

  // While the chat is on screen, tell the database so it sends no pushes for it. A failed
  // heartbeat only means a push may arrive while reading; nothing to show the viewer.
  useEffect(() => {
    if (!listening || !repository) return undefined;
    const beat = () => void repository.setViewing(rideId, true);
    beat();
    const timer = setInterval(beat, VIEWING_HEARTBEAT_MS);
    return () => {
      clearInterval(timer);
      void repository.setViewing(rideId, false);
    };
  }, [listening, repository, rideId]);

  // Everything shown while the screen is visible counts as read.
  const lastSeq = state.phase === 'ready' ? (state.messages.at(-1)?.seq ?? 0) : 0;
  useEffect(() => {
    if (!repository || !focused || !ready || lastSeq <= markedSeq.current) return;
    markedSeq.current = lastSeq;
    void repository.markRead(rideId, lastSeq).then((response) => {
      if (!response.ok && response.error.kind === 'noAccess') loseAccess();
    });
  }, [repository, focused, ready, lastSeq, rideId, loseAccess]);

  const deliver = useCallback(
    async (clientId: string, body: string) => {
      if (!repository) return;
      const response = await repository.send(rideId, clientId, body);
      if (response.ok) {
        update((current) => ({
          ...current,
          outgoing: current.outgoing.filter((o) => o.clientId !== clientId),
        }));
        void catchUp(repository);
        return;
      }
      if (response.error.kind === 'noAccess') {
        loseAccess();
        return;
      }
      update((current) => ({
        ...current,
        outgoing: current.outgoing.map((o) =>
          o.clientId === clientId ? { ...o, status: 'failed', error: response.error } : o,
        ),
      }));
      if (response.error.kind === 'closed' || response.error.kind === 'terms') {
        void refreshSummary(repository);
      }
    },
    [repository, rideId, update, catchUp, loseAccess, refreshSummary],
  );

  const send = useCallback(
    (text: string) => {
      const problem = validateMessage(text);
      if (problem) return problem;
      const current = stateRef.current;
      if (current.phase !== 'ready' || !current.summary.canSend) return chatError('closed').message;
      const body = text.trim();
      const clientId = newRequestKey();
      update((ready) => ({
        ...ready,
        outgoing: [...ready.outgoing, { clientId, body, status: 'sending', error: null }],
      }));
      void deliver(clientId, body);
      return null;
    },
    [deliver, update],
  );

  const retry = useCallback(
    (clientId: string) => {
      const current = stateRef.current;
      if (current.phase !== 'ready') return;
      const message = current.outgoing.find(
        (o) => o.clientId === clientId && o.status === 'failed',
      );
      if (!message) return;
      update((ready) => ({
        ...ready,
        outgoing: ready.outgoing.map((o) =>
          o.clientId === clientId ? { ...o, status: 'sending', error: null } : o,
        ),
      }));
      void deliver(clientId, message.body);
    },
    [deliver, update],
  );

  const discard = useCallback(
    (clientId: string) =>
      update((ready) => ({
        ...ready,
        outgoing: ready.outgoing.filter((o) => o.clientId !== clientId),
      })),
    [update],
  );

  const loadOlder = useCallback(() => {
    const current = stateRef.current;
    if (!repository || current.phase !== 'ready' || !current.hasOlder || current.loadingOlder)
      return;
    const before = current.messages[0]?.seq;
    if (before === undefined) return;
    update((ready) => ({ ...ready, loadingOlder: true }));
    void repository.listMessages(rideId, { before }).then((response) => {
      if (!response.ok) {
        if (response.error.kind === 'noAccess') loseAccess();
        else update((ready) => ({ ...ready, loadingOlder: false, syncError: response.error }));
        return;
      }
      const older = response.data;
      update((ready) => ({
        ...withMessages(ready, older),
        loadingOlder: false,
        hasOlder: older.length === RIDE_MESSAGE_PAGE && (older[0]?.seq ?? 1) > 1,
      }));
    });
  }, [repository, rideId, update, loseAccess]);

  const reload = useCallback(() => {
    markedSeq.current = 0;
    setState({ phase: 'loading' });
    setLoadTick((n) => n + 1);
  }, []);

  /** Runs one settings call; a lost access clears the chat, other errors are returned. */
  const act = useCallback(
    async <T>(
      call: (
        repo: ChatRepository,
      ) => Promise<{ ok: true; data: T } | { ok: false; error: ChatError }>,
      done: (data: T, repo: ChatRepository) => void,
    ): Promise<ChatError | null> => {
      if (!repository) return chatError('unknown');
      const response = await call(repository);
      if (!response.ok) {
        if (response.error.kind === 'noAccess') loseAccess();
        return response.error;
      }
      done(response.data, repository);
      return null;
    },
    [repository, loseAccess],
  );

  const acceptTerms = useCallback(async () => {
    const current = stateRef.current;
    if (current.phase !== 'ready') return chatError('unknown');
    const { termsVersion } = current.summary;
    return act(
      (repo) => repo.acceptTerms(termsVersion),
      () => update((ready) => ({ ...ready, summary: { ...ready.summary, termsAccepted: true } })),
    );
  }, [act, update]);

  const setMuted = useCallback(
    (muted: boolean) =>
      act(
        (repo) => repo.setMuted(rideId, muted),
        (stored) => update((ready) => ({ ...ready, summary: { ...ready.summary, muted: stored } })),
      ),
    [act, rideId, update],
  );

  const setBlocked = useCallback(
    (otherId: string, blocked: boolean) =>
      act(
        (repo) => repo.setBlocked(otherId, blocked),
        (_stored, repo) => {
          void catchUp(repo, true);
          void refreshSummary(repo);
        },
      ),
    [act, catchUp, refreshSummary],
  );

  const report = useCallback(
    (target: ChatReportTarget) =>
      act(
        (repo) => repo.report({ ...target, rideId }),
        () => undefined,
      ),
    [act, rideId],
  );

  return {
    state,
    send,
    retry,
    discard,
    loadOlder,
    reload,
    acceptTerms,
    setMuted,
    setBlocked,
    report,
  };
}
