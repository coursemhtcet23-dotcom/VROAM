import type { PostgrestError, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';
import {
  parseBlockedUser,
  parseRideChatSignal,
  parseRideChatSummary,
  parseRideMessage,
  RIDE_MESSAGE_PAGE,
  type BlockedUser,
  type ReportReason,
  type RideChatSignal,
  type RideChatSummary,
  type RideMessage,
} from './rideChat';

export type ChatErrorKind =
  | 'noAccess'
  | 'closed'
  | 'invalid'
  | 'terms'
  | 'rateLimitMinute'
  | 'rateLimitDay'
  | 'restricted'
  | 'cantBlock'
  | 'invalidReport'
  | 'offline'
  | 'sessionExpired'
  | 'unknown';

export interface ChatError {
  kind: ChatErrorKind;
  message: string;
}

export type ChatResult<T> = { ok: true; data: T } | { ok: false; error: ChatError };

const messages: Record<ChatErrorKind, string> = {
  noAccess: 'Only the ride’s creator and accepted riders can use this chat.',
  closed: 'This chat is closed, so new messages can’t be sent.',
  invalid: 'Write a message of up to 1,000 characters.',
  terms: 'Accept the ride chat rules before sending a message.',
  rateLimitMinute: 'You’re sending messages too quickly. Wait a minute and try again.',
  rateLimitDay: 'You’ve reached today’s limit. Try again tomorrow.',
  restricted:
    'Your account can’t send messages right now. Contact VROAM support if you think this is a mistake.',
  cantBlock: 'This person can’t be blocked.',
  invalidReport:
    'This can’t be reported. Choose a reason and keep any details under 500 characters.',
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  unknown: 'Something went wrong. Please try again.',
};

export const chatError = (kind: ChatErrorKind): ChatError => ({ kind, message: messages[kind] });
const fail = (kind: ChatErrorKind): { ok: false; error: ChatError } => ({
  ok: false,
  error: chatError(kind),
});

/** Exported for tests. */
export function toChatError(
  error: Pick<PostgrestError, 'code' | 'message'> & { hint?: string | null },
): { ok: false; error: ChatError } {
  switch (error.code) {
    case 'VRM01':
      return fail('noAccess');
    case 'VRM02':
      return fail('closed');
    case 'VRM03':
      return fail('invalid');
    case 'VRM04':
      return fail('terms');
    case 'VRM05':
      return fail(error.hint === 'minute' ? 'rateLimitMinute' : 'rateLimitDay');
    case 'VRM06':
      return fail('restricted');
    case 'VRM07':
      return fail('cantBlock');
    case 'VRM08':
      return fail('invalidReport');
    default: {
      const kind = toRepositoryError(error).kind;
      return fail(
        kind === 'offline' ? 'offline' : kind === 'sessionExpired' ? 'sessionExpired' : 'unknown',
      );
    }
  }
}

export interface SentMessage {
  id: string;
  seq: number;
}

/** What is reported: one message (its sender is reported) or a person on the ride. */
export type ChatReportSubject =
  { messageId: string; userId?: never } | { userId: string; messageId?: never };

export type ChatReportTarget = { reason: ReportReason; details: string } & ChatReportSubject;

export type ChatReport = ChatReportTarget & { rideId: string };

export type ChatConnection = 'connecting' | 'live' | 'down';

export interface ChatSubscription {
  /** Leaves the channel; the connection closes once no channel is left. */
  close(): void;
}

export interface ChatRepository {
  getSummary(rideId: string): Promise<ChatResult<RideChatSummary>>;
  /**
   * `after`: messages after that number (catching up); `before`: the page before it
   * (scrolling up); neither: the latest page. Always oldest first.
   */
  listMessages(
    rideId: string,
    page?: { after?: number; before?: number },
  ): Promise<ChatResult<RideMessage[]>>;
  /** A retry with the same client message id returns the first copy. */
  send(rideId: string, clientMessageId: string, body: string): Promise<ChatResult<SentMessage>>;
  markRead(rideId: string, seq: number): Promise<ChatResult<number>>;
  /** Records that the viewer accepted this version of the chat rules. */
  acceptTerms(version: string): Promise<ChatResult<string>>;
  setMuted(rideId: string, muted: boolean): Promise<ChatResult<boolean>>;
  /** The open chat screen's heartbeat: no pushes for this chat while it is open. */
  setViewing(rideId: string, viewing: boolean): Promise<ChatResult<void>>;
  setBlocked(userId: string, blocked: boolean): Promise<ChatResult<boolean>>;
  listBlocked(): Promise<ChatResult<BlockedUser[]>>;
  /** Returns the report's id (the open report's id when it was already reported). */
  report(report: ChatReport): Promise<ChatResult<string>>;
  /**
   * Live-update signals on the caller's own private channel. Signals carry no content:
   * read messages through listMessages, which checks access again.
   */
  subscribe(
    userId: string,
    onSignal: (signal: RideChatSignal) => void,
    onConnection: (state: ChatConnection) => void,
  ): ChatSubscription;
}

/** The caller's own channel; the database only lets them receive on it (changeset 062). */
export const rideChatTopic = (userId: string) => `ride-chat-user:${userId}`;

export function createChatRepository(client: SupabaseClient): ChatRepository {
  return {
    async getSummary(rideId) {
      const { data, error } = await client.rpc('get_ride_chat_summary', { p_ride_id: rideId });
      if (error) return toChatError(error);
      const summary = parseRideChatSummary(Array.isArray(data) ? data[0] : data);
      return summary ? { ok: true, data: summary } : fail('unknown');
    },

    async listMessages(rideId, page = {}) {
      const { data, error } = await client.rpc('list_ride_messages', {
        p_ride_id: rideId,
        p_after_seq: page.after ?? null,
        p_before_seq: page.before ?? null,
        p_limit: RIDE_MESSAGE_PAGE,
      });
      if (error) return toChatError(error);
      if (!Array.isArray(data)) return fail('unknown');
      const parsed = data.map(parseRideMessage);
      if (parsed.some((m) => m === null)) return fail('unknown');
      return { ok: true, data: parsed as RideMessage[] };
    },

    async send(rideId, clientMessageId, body) {
      const { data, error } = await client.rpc('send_ride_message', {
        p_ride_id: rideId,
        p_client_message_id: clientMessageId,
        p_body: body,
      });
      if (error) return toChatError(error);
      const row: unknown = Array.isArray(data) ? data[0] : data;
      const r = (typeof row === 'object' && row !== null ? row : {}) as Record<string, unknown>;
      const seq = Number(r.seq);
      if (typeof r.message_id !== 'string' || !Number.isInteger(seq)) return fail('unknown');
      return { ok: true, data: { id: r.message_id, seq } };
    },

    async markRead(rideId, seq) {
      const { data, error } = await client.rpc('mark_ride_chat_read', {
        p_ride_id: rideId,
        p_seq: seq,
      });
      if (error) return toChatError(error);
      const stored = Number(data);
      return Number.isInteger(stored) ? { ok: true, data: stored } : fail('unknown');
    },

    async acceptTerms(version) {
      const { data, error } = await client.rpc('accept_ride_chat_terms', { p_version: version });
      if (error) return toChatError(error);
      return typeof data === 'string' ? { ok: true, data } : fail('unknown');
    },

    async setMuted(rideId, muted) {
      const { data, error } = await client.rpc('set_ride_chat_muted', {
        p_ride_id: rideId,
        p_muted: muted,
      });
      if (error) return toChatError(error);
      return typeof data === 'boolean' ? { ok: true, data } : fail('unknown');
    },

    async setViewing(rideId, viewing) {
      const { error } = await client.rpc('set_ride_chat_viewing', {
        p_ride_id: rideId,
        p_viewing: viewing,
      });
      return error ? toChatError(error) : { ok: true, data: undefined };
    },

    async setBlocked(userId, blocked) {
      const { data, error } = await client.rpc('set_user_blocked', {
        p_user_id: userId,
        p_blocked: blocked,
      });
      if (error) return toChatError(error);
      return typeof data === 'boolean' ? { ok: true, data } : fail('unknown');
    },

    async listBlocked() {
      const { data, error } = await client.rpc('list_my_blocked_users');
      if (error) return toChatError(error);
      if (!Array.isArray(data)) return fail('unknown');
      const parsed = data.map(parseBlockedUser);
      if (parsed.some((u) => u === null)) return fail('unknown');
      return { ok: true, data: parsed as BlockedUser[] };
    },

    async report(report) {
      const { data, error } = await client.rpc('report_ride_chat', {
        p_ride_id: report.rideId,
        p_message_id: report.messageId ?? null,
        p_reported_user_id: report.userId ?? null,
        p_reason: report.reason,
        p_details: report.details.trim() || null,
      });
      if (error) return toChatError(error);
      return typeof data === 'string' ? { ok: true, data } : fail('unknown');
    },

    subscribe(userId, onSignal, onConnection) {
      let channel: RealtimeChannel | null = null;
      let closed = false;
      onConnection('connecting');
      // Private channels need the user's token on the socket before joining.
      void client.realtime
        .setAuth()
        .then(() => {
          if (closed) return;
          channel = client
            .channel(rideChatTopic(userId), { config: { private: true } })
            .on('broadcast', { event: '*' }, (message: { event?: unknown; payload?: unknown }) => {
              const signal = parseRideChatSignal(message.event, message.payload);
              if (signal) onSignal(signal);
            })
            .subscribe((status) => {
              if (closed) return;
              onConnection(status === 'SUBSCRIBED' ? 'live' : 'down');
            });
        })
        .catch(() => {
          if (!closed) onConnection('down');
        });
      return {
        close() {
          closed = true;
          if (channel) void client.removeChannel(channel);
          channel = null;
        },
      };
    },
  };
}
