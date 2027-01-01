/**
 * What VROAM needs from its backend, in VROAM's own terms (VROAM-26). Screens, providers and
 * repositories use only these types. The one implementation today is Supabase
 * (./supabase); moving to another backend means writing another implementation and choosing
 * it in ./index.ts. See docs/AWS_MIGRATION.md.
 */

/** A refusal or failure from the database. `code` is the SQLSTATE (or the API's own code). */
export interface BackendError {
  code: string;
  message: string;
  /** Tells apart refusals that share a code. */
  hint?: string | null;
}

export interface BackendResult<T = unknown> {
  data: T;
  error: BackendError | null;
}

/** Calls VROAM's PostgreSQL functions, which hold the business rules and access checks. */
export interface DatabaseFunctions {
  rpc(name: string, args?: Record<string, unknown>): Promise<BackendResult>;
}

/** Reads a row the signed-in user may see (row-level security decides). */
export interface DatabaseTables {
  findOne<Row>(
    table: string,
    columns: string,
    key: { column: string; value: string },
  ): Promise<BackendResult<Row | null>>;
}

/** Why a server function call failed. `body` is the function's own JSON answer, if it sent one. */
export type ServerFunctionFailure =
  { kind: 'network' } | { kind: 'http'; status: number | null; body: unknown } | { kind: 'other' };

/** Calls a server function (e.g. `geo-search`) as the signed-in user. */
export interface ServerFunctions {
  invoke(
    name: string,
    body: Record<string, unknown>,
  ): Promise<{ data: unknown; error: ServerFunctionFailure | null }>;
}

/** The state of the person's own live-update channel. */
export type ChannelConnection = 'connecting' | 'live' | 'down';

export interface ChannelListener {
  onEvent(event: unknown, payload: unknown): void;
  onConnection(state: ChannelConnection): void;
}

export interface ChannelSubscription {
  /** Stops listening; the channel (and, with no other channel, the connection) closes with the last listener. */
  close(): void;
}

/** Live signals. They carry ids only; the app then loads the data through the access checks. */
export interface LiveUpdates {
  /** Listens on the person's own private channel; only they may receive on it. */
  listenToUser(userId: string, listener: ChannelListener): ChannelSubscription;
}

/** The signed-in person, as the Google sign-in describes them. Never treated as verified data. */
export interface SignedInUser {
  /** VROAM's permanent user id (`profiles.id`). It must survive a change of backend. */
  id: string;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
}

export interface Session {
  user: SignedInUser;
}

export type SignInStart =
  { ok: true; url: string } | { ok: false; reason: 'offline' | 'providerUnavailable' | 'unknown' };

export type SignInFinish =
  { ok: true } | { ok: false; reason: 'offline' | 'exchangeFailed' | 'unknown' };

export interface BackendAuth {
  /** The session stored on this phone. `expired` when one was stored but can't be used. */
  restoreSession(): Promise<{ session: Session | null; expired: boolean }>;
  /** Calls back on every sign-in, refresh and sign-out; returns a function that stops it. */
  onSessionChange(listener: (session: Session | null) => void): () => void;
  /** Keeps the session fresh; on only while the app is in the foreground. */
  setAutoRefresh(on: boolean): void;
  /** The address of Google's sign-in page, which returns to `redirectUrl` with a code. */
  startGoogleSignIn(redirectUrl: string): Promise<SignInStart>;
  /** Exchanges the returned code for a session, which then arrives by `onSessionChange`. */
  finishSignIn(code: string): Promise<SignInFinish>;
  /** Signs out on this phone only. False when it failed and the session is kept. */
  signOut(): Promise<boolean>;
}

export interface Backend extends DatabaseFunctions, DatabaseTables, LiveUpdates {
  auth: BackendAuth;
  functions: ServerFunctions;
}
