import type { Backend, BackendResult, ChannelListener, Session } from '../backend';

/** A made-up signed-in person for tests. */
export const testSession: Session = {
  user: {
    id: '00000000-0000-4000-8000-00000000000a',
    email: 'test.user@example.invalid',
    fullName: 'Test User',
    avatarUrl: 'https://example.invalid/a.png',
  },
};

type Answer = unknown | ((args: Record<string, unknown> | undefined) => unknown);

/**
 * A backend in memory, for tests: it shows that the app needs only ./backend's interface
 * (VROAM-26). `functions` answers database functions by name, `rows` answers table reads;
 * anything else fails loudly with the name that was missing.
 */
export function createFakeBackend({
  session = null,
  functions = {},
  rows = {},
}: {
  session?: Session | null;
  functions?: Record<string, Answer>;
  rows?: Record<string, unknown>;
} = {}) {
  let current = session;
  const sessionListeners = new Set<(session: Session | null) => void>();
  const liveListeners = new Map<string, Set<ChannelListener>>();
  const setSession = (next: Session | null) => {
    current = next;
    sessionListeners.forEach((listener) => listener(next));
  };
  const missing = (name: string): BackendResult<null> => ({
    data: null,
    error: { code: 'TEST', message: `The fake backend has no answer for ${name}` },
  });

  const auth = {
    restoreSession: jest.fn(async () => ({ session: current, expired: false })),
    onSessionChange: jest.fn((listener: (session: Session | null) => void) => {
      sessionListeners.add(listener);
      return () => void sessionListeners.delete(listener);
    }),
    setAutoRefresh: jest.fn(),
    startGoogleSignIn: jest.fn(async (redirectUrl: string) => ({
      ok: true as const,
      url: `https://sign-in.example.invalid/?redirect=${redirectUrl}`,
    })),
    finishSignIn: jest.fn(async () => {
      setSession(testSession);
      return { ok: true as const };
    }),
    signOut: jest.fn<Promise<boolean>, []>(async () => {
      setSession(null);
      return true;
    }),
  } satisfies Backend['auth'];

  const backend = {
    auth,
    rpc: jest.fn(async (name: string, args?: Record<string, unknown>) => {
      if (!(name in functions)) return missing(name);
      const answer = functions[name];
      return { data: typeof answer === 'function' ? answer(args) : answer, error: null };
    }),
    async findOne<Row>(table: string): Promise<BackendResult<Row | null>> {
      return table in rows ? { data: rows[table] as Row, error: null } : missing(table);
    },
    functions: { invoke: jest.fn(async () => ({ data: null, error: { kind: 'other' as const } })) },
    listenToUser(userId: string, listener: ChannelListener) {
      const listeners = liveListeners.get(userId) ?? new Set();
      liveListeners.set(userId, listeners.add(listener));
      listener.onConnection('live');
      return { close: () => void listeners.delete(listener) };
    },
  } satisfies Backend;

  return {
    backend,
    setSession,
    /** Sends a live signal to everyone listening for this person. */
    signal: (userId: string, event: string, payload: unknown) =>
      liveListeners.get(userId)?.forEach((listener) => listener.onEvent(event, payload)),
    listenerCount: (userId: string) => liveListeners.get(userId)?.size ?? 0,
  };
}
