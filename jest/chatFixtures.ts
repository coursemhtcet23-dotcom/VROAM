import type {
  ChatConnection,
  ChatRepository,
  ChatResult,
  SentMessage,
} from '../src/features/chat/chatRepository';
import type {
  BlockedUser,
  RideChatSignal,
  RideChatSummary,
  RideMessage,
} from '../src/features/chat/rideChat';

export const CHAT_RIDE_ID = '10000000-0000-4000-8000-000000000001';
export const CARA_ID = '00000000-0000-4000-8000-0000000000ca';
export const BOB_ID = '00000000-0000-4000-8000-00000000000b';
export const CHAT_TERMS_VERSION = 'ride-chat-2026-12';

/** A made-up chat message; defaults to Cara (the creator) writing. */
export const chatMessage = (overrides: Partial<RideMessage> = {}): RideMessage => ({
  id: `m-${overrides.seq ?? 1}`,
  seq: 1,
  kind: 'text',
  senderId: CARA_ID,
  senderName: 'Cara Shah',
  senderPhotoUrl: null,
  senderIsCreator: true,
  body: 'Meet at gate 1',
  state: 'visible',
  createdAt: new Date('2026-12-23T10:00:00+05:30'),
  clientMessageId: null,
  ...overrides,
});

export const openSummary = (
  overrides: Partial<Extract<RideChatSummary, { canRead: true }>> = {},
): RideChatSummary => ({
  canRead: true,
  canSend: true,
  closeReason: null,
  deleteOn: null,
  lastSeq: 0,
  unreadCount: 0,
  muted: false,
  termsVersion: CHAT_TERMS_VERSION,
  termsAccepted: true,
  ...overrides,
});

export type FakeChatRepository = jest.Mocked<ChatRepository> & {
  /** Delivers a live-update signal to the open subscription. */
  emit(signal: RideChatSignal): void;
  /** Reports a connection change to the open subscription. */
  connect(state: ChatConnection): void;
  /** Subscriptions opened and whether each is closed. */
  subscriptions: { userId: string; closed: boolean }[];
};

/** A chat repository whose methods are spies; defaults: an open, empty chat. */
export function fakeChatRepository(overrides: Partial<ChatRepository> = {}): FakeChatRepository {
  let onSignal: ((signal: RideChatSignal) => void) | null = null;
  let onConnection: ((state: ChatConnection) => void) | null = null;
  const subscriptions: { userId: string; closed: boolean }[] = [];
  const repository = {
    getSummary: jest.fn(async (): Promise<ChatResult<RideChatSummary>> => ({
      ok: true,
      data: openSummary(),
    })),
    listMessages: jest.fn(async (): Promise<ChatResult<RideMessage[]>> => ({ ok: true, data: [] })),
    send: jest.fn(async (): Promise<ChatResult<SentMessage>> => ({
      ok: true,
      data: { id: 'sent', seq: 99 },
    })),
    markRead: jest.fn(async (_rideId: string, seq: number): Promise<ChatResult<number>> => ({
      ok: true,
      data: seq,
    })),
    acceptTerms: jest.fn(async (version: string): Promise<ChatResult<string>> => ({
      ok: true,
      data: version,
    })),
    setMuted: jest.fn(async (_rideId: string, muted: boolean): Promise<ChatResult<boolean>> => ({
      ok: true,
      data: muted,
    })),
    setViewing: jest.fn(async (): Promise<ChatResult<void>> => ({ ok: true, data: undefined })),
    setBlocked: jest.fn(
      async (_userId: string, blocked: boolean): Promise<ChatResult<boolean>> => ({
        ok: true,
        data: blocked,
      }),
    ),
    listBlocked: jest.fn(async (): Promise<ChatResult<BlockedUser[]>> => ({ ok: true, data: [] })),
    report: jest.fn(async (): Promise<ChatResult<string>> => ({ ok: true, data: 'report-1' })),
    subscribe: jest.fn(
      (
        userId: string,
        signal: (s: RideChatSignal) => void,
        connection: (s: ChatConnection) => void,
      ) => {
        const entry = { userId, closed: false };
        subscriptions.push(entry);
        onSignal = signal;
        onConnection = connection;
        return {
          close: () => {
            entry.closed = true;
          },
        };
      },
    ),
    ...overrides,
  } as jest.Mocked<ChatRepository>;
  return Object.assign(repository, {
    emit: (signal: RideChatSignal) => onSignal?.(signal),
    connect: (state: ChatConnection) => onConnection?.(state),
    subscriptions,
  });
}
