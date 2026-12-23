/**
 * Ride group chat (VROAM-21): one chat per ride for its creator and accepted riders. The
 * database decides who can read and send (changelog 018); this module only shapes rows for
 * display. Messages are kept in memory while the chat screen is open, never on the device.
 */

/** The longest message, in characters (the database counts characters, not bytes). */
export const RIDE_MESSAGE_MAX = 1000;
/** Messages fetched per page. */
export const RIDE_MESSAGE_PAGE = 50;

export type RideMessageKind = 'text' | 'joined' | 'left' | 'removed';

/**
 * visible: shown as written; hidden: hidden by VROAM staff after a report; removed: the sender
 * deleted their account; blocked: from someone the viewer blocked (not shown).
 */
export type RideMessageState = 'visible' | 'hidden' | 'removed' | 'blocked';

export interface RideMessage {
  id: string;
  /** Position in the chat: increases with every message and system line, without gaps. */
  seq: number;
  kind: RideMessageKind;
  senderId: string;
  /** The sender's current name ("Deleted user" after account deletion). */
  senderName: string;
  senderPhotoUrl: string | null;
  senderIsCreator: boolean;
  /** Visible text messages only. */
  body: string | null;
  state: RideMessageState;
  createdAt: Date;
  /** The id the app chose when sending; only on the viewer's own messages. */
  clientMessageId: string | null;
}

export type RideChatCloseReason = 'completed' | 'cancelled' | 'expired';

export type RideChatSummary =
  | { canRead: false }
  | {
      canRead: true;
      canSend: boolean;
      /** Null while the chat is open. */
      closeReason: RideChatCloseReason | null;
      /** When the chat stops being readable and its messages are deleted; null while open. */
      deleteOn: Date | null;
      lastSeq: number;
      unreadCount: number;
      /** No pushes for this chat. */
      muted: boolean;
      /** The chat rules the viewer must accept before their first message. */
      termsVersion: string;
      termsAccepted: boolean;
    };

/** A live-update signal on the caller's own channel: only a ride id and a message number. */
export interface RideChatSignal {
  /** refresh: a message was hidden by staff; reload what is shown. */
  event: 'message' | 'access' | 'closed' | 'refresh';
  rideId: string;
  seq: number;
}

const asDate = (value: unknown): Date | null => {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const asCount = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
};

const KINDS: readonly RideMessageKind[] = ['text', 'joined', 'left', 'removed'];
const STATES: readonly RideMessageState[] = ['visible', 'hidden', 'removed', 'blocked'];

/** Exported for tests. Null when the row isn't the expected shape. */
export function parseRideMessage(row: unknown): RideMessage | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const seq = asCount(r.seq);
  const createdAt = asDate(r.created_at);
  const kind = KINDS.find((k) => k === r.kind);
  const state = STATES.find((s) => s === r.state);
  if (
    typeof r.message_id !== 'string' ||
    seq === null ||
    seq === 0 ||
    !kind ||
    !state ||
    typeof r.sender_id !== 'string' ||
    typeof r.sender_name !== 'string' ||
    typeof r.sender_is_creator !== 'boolean' ||
    createdAt === null ||
    (kind === 'text' && state === 'visible' && typeof r.body !== 'string')
  ) {
    return null;
  }
  return {
    id: r.message_id,
    seq,
    kind,
    senderId: r.sender_id,
    senderName: r.sender_name,
    senderPhotoUrl: typeof r.sender_photo_url === 'string' ? r.sender_photo_url : null,
    senderIsCreator: r.sender_is_creator,
    body: kind === 'text' && state === 'visible' ? (r.body as string) : null,
    state,
    createdAt,
    clientMessageId: typeof r.client_message_id === 'string' ? r.client_message_id : null,
  };
}

const CLOSE_REASONS: readonly RideChatCloseReason[] = ['completed', 'cancelled', 'expired'];

/** Exported for tests. Null when the row isn't the expected shape. */
export function parseRideChatSummary(row: unknown): RideChatSummary | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  if (r.can_read === false) return { canRead: false };
  if (r.can_read !== true || typeof r.can_send !== 'boolean') return null;
  const lastSeq = asCount(r.last_seq);
  const unreadCount = asCount(r.unread_count);
  const closeReason =
    r.close_reason === null ? null : (CLOSE_REASONS.find((c) => c === r.close_reason) ?? undefined);
  const deleteOn = r.delete_on === null ? null : asDate(r.delete_on);
  if (lastSeq === null || unreadCount === null || closeReason === undefined) return null;
  if (closeReason !== null && deleteOn === null) return null;
  if (
    typeof r.muted !== 'boolean' ||
    typeof r.terms_version !== 'string' ||
    typeof r.terms_accepted !== 'boolean'
  ) {
    return null;
  }
  return {
    canRead: true,
    canSend: r.can_send,
    closeReason,
    deleteOn,
    lastSeq,
    unreadCount,
    muted: r.muted,
    termsVersion: r.terms_version,
    termsAccepted: r.terms_accepted,
  };
}

/** Exported for tests. Null for anything that isn't a ride chat signal. */
export function parseRideChatSignal(event: unknown, payload: unknown): RideChatSignal | null {
  if (event !== 'message' && event !== 'access' && event !== 'closed' && event !== 'refresh')
    return null;
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  const seq = asCount(p.seq);
  if (typeof p.rideId !== 'string' || seq === null) return null;
  return { event, rideId: p.rideId, seq };
}

/** Adds messages, keeping one copy of each (by number) in order. */
export function mergeMessages(
  current: readonly RideMessage[],
  incoming: readonly RideMessage[],
): RideMessage[] {
  if (incoming.length === 0) return current as RideMessage[];
  const bySeq = new Map<number, RideMessage>();
  for (const m of current) bySeq.set(m.seq, m);
  for (const m of incoming) bySeq.set(m.seq, m);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Characters as the database counts them (code points), after trimming. */
export const messageLength = (text: string): number => [...text.trim()].length;

/** Null when the text can be sent, otherwise what to fix. */
export function validateMessage(text: string): string | null {
  const length = messageLength(text);
  if (length === 0) return 'Write a message first.';
  if (length > RIDE_MESSAGE_MAX)
    return `Messages can be up to ${RIDE_MESSAGE_MAX.toLocaleString('en-IN')} characters.`;
  return null;
}

/** "Alice Iyer joined the ride", or "You joined the ride" for the viewer. */
export function systemLine(
  message: Pick<RideMessage, 'kind' | 'senderId' | 'senderName'>,
  viewerId: string,
): string {
  const who = message.senderId === viewerId ? 'You' : message.senderName;
  switch (message.kind) {
    case 'joined':
      return `${who} joined the ride`;
    case 'left':
      return `${who} left the ride`;
    case 'removed':
      return `${who} ${message.senderId === viewerId ? 'were' : 'was'} removed from the ride`;
    case 'text':
      return '';
  }
}

/** "2 January 2027". */
export const formatDeleteDate = (date: Date): string =>
  date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

/** The notice shown once the chat is closed (exact wording from VROAM-21). */
export function closedNotice(reason: RideChatCloseReason, deleteOn: Date): string {
  const date = formatDeleteDate(deleteOn);
  return reason === 'expired'
    ? `This chat is closed because the ride's departure was over 30 days ago. Messages will be deleted on ${date}.`
    : `This ride is over, so the chat is closed. Messages will be deleted on ${date}.`;
}

/** "10:42 am" today, otherwise "12 Dec, 10:42 am". */
export function formatMessageTime(date: Date, now: Date = new Date()): string {
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? time
    : `${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** The button label's unread part: "3 new", "99+ new", or nothing. */
export const unreadLabel = (count: number): string | null =>
  count <= 0 ? null : count > 99 ? '99+ new' : `${count} new`;

/** What a message shows instead of its text when it isn't visible. */
export const HIDDEN_MESSAGE_TEXT = 'This message was hidden by VROAM staff.';
export const REMOVED_MESSAGE_TEXT = 'This message was removed.';

/**
 * The ride chat rules shown before a person's first message (version ride-chat-2026-12, the
 * version the database expects; docs/TERMS_OF_USE.md has the full terms).
 */
export const CHAT_RULES: readonly string[] = [
  'Be respectful. No harassment, hate, threats or sexual content.',
  'No spam, scams or requests for money outside the ride’s fare.',
  'Don’t share other people’s private information.',
  'Never share your UPI PIN, OTP or passwords.',
  'Messages can be reported. VROAM staff may read reported messages and hide them, and may suspend accounts that break these rules.',
  'Messages are deleted 10 days after the chat closes; reported messages are kept until the report is reviewed.',
];

export type ReportReason =
  'harassment' | 'hate' | 'sexual' | 'spam_scam' | 'private_info' | 'threats' | 'other';

/** Report reasons in the order shown; the database records its own label for staff. */
export const REPORT_REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'spam_scam', label: 'Spam or a scam' },
  { value: 'private_info', label: 'Sharing private information' },
  { value: 'threats', label: 'Threats or violence' },
  { value: 'other', label: 'Something else' },
];

/** The longest optional report details, in characters. */
export const REPORT_DETAILS_MAX = 500;

/** A person the viewer blocked. */
export interface BlockedUser {
  userId: string;
  displayName: string;
}

/** Exported for tests. Null when the row isn't the expected shape. */
export function parseBlockedUser(row: unknown): BlockedUser | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.user_id !== 'string' || typeof r.display_name !== 'string') return null;
  return { userId: r.user_id, displayName: r.display_name };
}
