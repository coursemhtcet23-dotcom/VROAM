import { chatMessage } from '../../../../jest/chatFixtures';
import {
  closedNotice,
  formatMessageTime,
  mergeMessages,
  messageLength,
  parseRideChatSignal,
  parseRideChatSummary,
  parseRideMessage,
  systemLine,
  unreadLabel,
  validateMessage,
} from '../rideChat';

const row = {
  message_id: 'm1',
  seq: '3',
  kind: 'text',
  sender_id: 'u1',
  sender_name: 'Cara Shah',
  sender_photo_url: null,
  sender_is_creator: true,
  body: 'Hello',
  created_at: '2026-12-23T04:30:00Z',
  client_message_id: null,
  state: 'visible',
};

describe('parseRideMessage', () => {
  it('reads a message row (bigint numbers may arrive as strings)', () => {
    expect(parseRideMessage(row)).toEqual({
      id: 'm1',
      seq: 3,
      kind: 'text',
      senderId: 'u1',
      senderName: 'Cara Shah',
      senderPhotoUrl: null,
      senderIsCreator: true,
      body: 'Hello',
      state: 'visible',
      createdAt: new Date('2026-12-23T04:30:00Z'),
      clientMessageId: null,
    });
  });

  it('reads hidden, removed and blocked messages without their text (VROAM-21)', () => {
    for (const state of ['hidden', 'removed', 'blocked'] as const) {
      expect(parseRideMessage({ ...row, state, body: null })).toMatchObject({ state, body: null });
    }
    // Text is never shown for a message that isn't visible, even if a row carried it.
    expect(parseRideMessage({ ...row, state: 'hidden' })?.body).toBeNull();
  });

  it('reads system lines without a body and the viewer’s own client id', () => {
    expect(parseRideMessage({ ...row, kind: 'left', body: null })?.body).toBeNull();
    expect(parseRideMessage({ ...row, client_message_id: 'c1' })?.clientMessageId).toBe('c1');
  });

  it.each([
    ['no id', { message_id: null }],
    ['seq 0', { seq: 0 }],
    ['unknown kind', { kind: 'photo' }],
    ['text without body', { body: null }],
    ['bad time', { created_at: 'soon' }],
    ['no creator flag', { sender_is_creator: 'yes' }],
    ['unknown state', { state: 'edited' }],
    ['no state', { state: undefined }],
  ])('rejects %s', (_label, change) => {
    expect(parseRideMessage({ ...row, ...change })).toBeNull();
  });
});

describe('parseRideChatSummary', () => {
  const open = {
    can_read: true,
    can_send: true,
    close_reason: null,
    closes_at: null,
    delete_on: null,
    last_seq: 4,
    unread_count: 2,
    muted: false,
    terms_version: 'ride-chat-2026-12',
    terms_accepted: true,
  };

  it('reads open, closed and no-access summaries', () => {
    expect(parseRideChatSummary(open)).toEqual({
      canRead: true,
      canSend: true,
      closeReason: null,
      deleteOn: null,
      lastSeq: 4,
      unreadCount: 2,
      muted: false,
      termsVersion: 'ride-chat-2026-12',
      termsAccepted: true,
    });
    expect(
      parseRideChatSummary({
        ...open,
        can_send: false,
        close_reason: 'expired',
        delete_on: '2027-01-02T00:00:00Z',
      }),
    ).toMatchObject({ closeReason: 'expired', deleteOn: new Date('2027-01-02T00:00:00Z') });
    expect(parseRideChatSummary({ ...open, can_read: false, can_send: false })).toEqual({
      canRead: false,
    });
  });

  it('rejects unexpected shapes', () => {
    expect(parseRideChatSummary(null)).toBeNull();
    expect(parseRideChatSummary({ ...open, close_reason: 'paused' })).toBeNull();
    expect(
      parseRideChatSummary({ ...open, close_reason: 'completed', delete_on: null }),
    ).toBeNull();
    expect(parseRideChatSummary({ ...open, unread_count: -1 })).toBeNull();
    expect(parseRideChatSummary({ ...open, muted: null })).toBeNull();
    expect(parseRideChatSummary({ ...open, terms_accepted: undefined })).toBeNull();
  });
});

describe('parseRideChatSignal', () => {
  it('accepts only the four events with a ride id and number', () => {
    expect(parseRideChatSignal('message', { rideId: 'r1', seq: 5 })).toEqual({
      event: 'message',
      rideId: 'r1',
      seq: 5,
    });
    expect(parseRideChatSignal('access', { rideId: 'r1', seq: 0 })?.event).toBe('access');
    expect(parseRideChatSignal('refresh', { rideId: 'r1', seq: 9 })?.event).toBe('refresh');
    expect(parseRideChatSignal('typing', { rideId: 'r1', seq: 5 })).toBeNull();
    expect(parseRideChatSignal('message', { seq: 5 })).toBeNull();
    expect(parseRideChatSignal('message', 'r1')).toBeNull();
  });
});

describe('mergeMessages', () => {
  it('keeps one copy of each message, in order', () => {
    const merged = mergeMessages(
      [chatMessage({ seq: 2 }), chatMessage({ seq: 4 })],
      [
        chatMessage({ seq: 3 }),
        chatMessage({ seq: 4, body: 'newer copy' }),
        chatMessage({ seq: 1 }),
      ],
    );
    expect(merged.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(merged[3]?.body).toBe('newer copy');
  });
});

describe('validateMessage', () => {
  it('counts characters after trimming, like the database', () => {
    expect(messageLength('  hi  ')).toBe(2);
    expect(messageLength('🚕🚕')).toBe(2);
    expect(validateMessage('   ')).toBe('Write a message first.');
    expect(validateMessage('x'.repeat(1000))).toBeNull();
    expect(validateMessage('🚕'.repeat(1000))).toBeNull();
    expect(validateMessage('x'.repeat(1001))).toBe('Messages can be up to 1,000 characters.');
  });
});

describe('wording', () => {
  it('describes system lines, using “You” for the viewer', () => {
    const line = (kind: 'joined' | 'left' | 'removed', senderId: string) =>
      systemLine({ kind, senderId, senderName: 'Amy Das' }, 'me');
    expect(line('joined', 'amy')).toBe('Amy Das joined the ride');
    expect(line('left', 'amy')).toBe('Amy Das left the ride');
    expect(line('removed', 'amy')).toBe('Amy Das was removed from the ride');
    expect(line('joined', 'me')).toBe('You joined the ride');
    expect(line('removed', 'me')).toBe('You were removed from the ride');
  });

  it('uses the exact closed notices', () => {
    const date = new Date('2027-01-02T12:00:00+05:30');
    expect(closedNotice('completed', date)).toBe(
      'This ride is over, so the chat is closed. Messages will be deleted on 2 January 2027.',
    );
    expect(closedNotice('cancelled', date)).toBe(
      'This ride is over, so the chat is closed. Messages will be deleted on 2 January 2027.',
    );
    expect(closedNotice('expired', date)).toBe(
      "This chat is closed because the ride's departure was over 30 days ago. Messages will be deleted on 2 January 2027.",
    );
  });

  it('formats message times and unread counts', () => {
    const now = new Date(2026, 11, 23, 18, 0);
    expect(formatMessageTime(new Date(2026, 11, 23, 10, 5), now)).toMatch(/^10:05\sam$/i);
    expect(formatMessageTime(new Date(2026, 11, 20, 16, 30), now)).toMatch(/^20 Dec, 4:30\spm$/i);
    expect(unreadLabel(0)).toBeNull();
    expect(unreadLabel(3)).toBe('3 new');
    expect(unreadLabel(120)).toBe('99+ new');
  });
});
