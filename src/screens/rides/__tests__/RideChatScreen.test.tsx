import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { Session } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import {
  BOB_ID,
  CHAT_RIDE_ID,
  chatMessage,
  fakeChatRepository,
  openSummary,
  type FakeChatRepository,
} from '../../../../jest/chatFixtures';
import { AuthContextProvider, type AuthContextValue } from '../../../features/auth/AuthProvider';
import { chatError } from '../../../features/chat/chatRepository';
import { ChatRepositoryProvider } from '../../../features/chat/ChatProvider';
import { RIDE_MESSAGE_PAGE } from '../../../features/chat/rideChat';
import type { RootStackParamList } from '../../../navigation/types';
import { RideChatScreen } from '../RideChatScreen';

const ME = '00000000-0000-4000-8000-00000000000a';

const session = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: ME,
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  },
} as Session;

const auth: AuthContextValue = {
  state: { status: 'signedIn', session },
  signInWithGoogle: jest.fn(),
  completeSignInFromCallback: jest.fn(),
  signOut: jest.fn(),
};

const Stack = createNativeStackNavigator<RootStackParamList>();

async function renderChat(repository: FakeChatRepository) {
  const view = await render(
    <AuthContextProvider value={auth}>
      <ChatRepositoryProvider repository={repository}>
        <NavigationContainer>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen
              name="RideChat"
              component={RideChatScreen}
              initialParams={{ rideId: CHAT_RIDE_ID, route: 'Borivali East → VJTI Campus' }}
            />
          </Stack.Navigator>
        </NavigationContainer>
      </ChatRepositoryProvider>
    </AuthContextProvider>,
  );
  return view;
}

const HISTORY = [
  chatMessage({
    seq: 1,
    kind: 'joined',
    senderId: ME,
    senderName: 'Alice Iyer',
    senderIsCreator: false,
    body: null,
  }),
  chatMessage({
    seq: 2,
    kind: 'joined',
    senderId: BOB_ID,
    senderName: 'Bob Mehta',
    senderIsCreator: false,
    body: null,
  }),
  chatMessage({ seq: 3, body: 'Meet at gate 1' }),
  chatMessage({
    seq: 4,
    senderId: ME,
    senderName: 'Alice Iyer',
    senderIsCreator: false,
    body: 'On my way',
  }),
  chatMessage({
    seq: 5,
    kind: 'left',
    senderId: BOB_ID,
    senderName: 'Bob Mehta',
    senderIsCreator: false,
    body: null,
  }),
];

const withHistory = (messages = HISTORY) =>
  fakeChatRepository({
    getSummary: jest.fn(async () => ({
      ok: true as const,
      data: openSummary({ lastSeq: messages.at(-1)?.seq ?? 0 }),
    })),
    listMessages: jest.fn(async (_rideId: string, page?: { after?: number; before?: number }) => ({
      ok: true as const,
      data: page?.after !== undefined || page?.before !== undefined ? [] : messages,
    })),
  });

const typeAndSend = async (text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByTestId('ride-chat-input'), text);
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('ride-chat-send'));
  });
};

describe('RideChatScreen', () => {
  it('shows the history with names, the creator, system lines and the safety notice', async () => {
    const repository = withHistory();
    await renderChat(repository);

    expect(await screen.findByText('Meet at gate 1')).toBeOnTheScreen();
    expect(screen.getByText('Borivali East → VJTI Campus')).toBeOnTheScreen();
    expect(screen.getByText('Cara Shah')).toBeOnTheScreen();
    expect(screen.getByText('Creator')).toBeOnTheScreen();
    expect(screen.getByText('You joined the ride')).toBeOnTheScreen();
    expect(screen.getByText('Bob Mehta joined the ride')).toBeOnTheScreen();
    expect(screen.getByText('Bob Mehta left the ride')).toBeOnTheScreen();
    expect(screen.getByTestId('ride-chat-own-message')).toHaveTextContent(/On my way/);
    expect(screen.getByTestId('ride-chat-safety')).toHaveTextContent(
      /Never share your UPI PIN, OTP or passwords/,
    );
    expect(screen.getByLabelText(/^Cara Shah, creator, .*: Meet at gate 1$/)).toBeOnTheScreen();
    await waitFor(() => expect(repository.markRead).toHaveBeenCalledWith(CHAT_RIDE_ID, 5));
    expect(repository.subscribe).toHaveBeenCalledWith(
      ME,
      expect.any(Function),
      expect.any(Function),
    );
  });

  it('shows a skeleton while loading, then the empty state', async () => {
    let finish: () => void = () => undefined;
    const repository = fakeChatRepository({
      listMessages: jest.fn(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ ok: true, data: [] });
          }),
      ),
    });
    await renderChat(repository);
    expect(screen.getByTestId('ride-chat-loading')).toBeOnTheScreen();
    await act(async () => finish());
    expect(await screen.findByTestId('ride-chat-empty')).toBeOnTheScreen();
    expect(screen.getByTestId('ride-chat-safety')).toBeOnTheScreen();
  });

  it('sends trimmed text with a new message id, shows it as sending, then fetches it', async () => {
    let deliver: () => void = () => undefined;
    const repository = withHistory();
    repository.send.mockImplementation(
      () =>
        new Promise((resolve) => {
          deliver = () => resolve({ ok: true, data: { id: 'm-6', seq: 6 } });
        }),
    );
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');

    await typeAndSend('  See you in 5  ');
    expect(repository.send).toHaveBeenCalledWith(
      CHAT_RIDE_ID,
      expect.stringMatching(/^[0-9a-f-]{36}$/),
      'See you in 5',
    );
    expect(screen.getByTestId('ride-chat-sending')).toHaveTextContent(/See you in 5.*Sending…/);
    expect(screen.getByTestId('ride-chat-input')).toHaveProp('value', '');

    repository.listMessages.mockResolvedValueOnce({
      ok: true,
      data: [
        chatMessage({
          seq: 6,
          senderId: ME,
          senderName: 'Alice Iyer',
          senderIsCreator: false,
          body: 'See you in 5',
        }),
      ],
    });
    await act(async () => deliver());
    await waitFor(() => expect(screen.queryByTestId('ride-chat-sending')).not.toBeOnTheScreen());
    expect(repository.listMessages).toHaveBeenLastCalledWith(CHAT_RIDE_ID, { after: 5 });
    expect(screen.getAllByTestId('ride-chat-own-message')).toHaveLength(2);
  });

  it('a failed send can be retried with the same id, so it is never stored twice', async () => {
    const repository = withHistory();
    repository.send.mockResolvedValueOnce({ ok: false, error: chatError('offline') });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');

    await typeAndSend('Running late');
    expect(await screen.findByTestId('ride-chat-failed')).toHaveTextContent(
      /Not sent\. You seem to be offline/,
    );
    const firstId = repository.send.mock.calls[0]?.[1];

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(repository.send).toHaveBeenCalledTimes(2);
    expect(repository.send.mock.calls[1]?.[1]).toBe(firstId);
    await waitFor(() => expect(screen.queryByTestId('ride-chat-failed')).not.toBeOnTheScreen());
  });

  it('drops an unsent copy once the database returns it (the reply was lost)', async () => {
    const repository = withHistory();
    repository.send.mockResolvedValueOnce({ ok: false, error: chatError('offline') });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await typeAndSend('Lost reply');
    await screen.findByTestId('ride-chat-failed');
    const clientId = repository.send.mock.calls[0]?.[1] ?? '';

    repository.listMessages.mockResolvedValueOnce({
      ok: true,
      data: [
        chatMessage({
          seq: 6,
          senderId: ME,
          senderName: 'Alice Iyer',
          senderIsCreator: false,
          body: 'Lost reply',
          clientMessageId: clientId,
        }),
      ],
    });
    await act(async () => repository.emit({ event: 'message', rideId: CHAT_RIDE_ID, seq: 6 }));
    await waitFor(() => expect(screen.queryByTestId('ride-chat-failed')).not.toBeOnTheScreen());
    expect(screen.getAllByText('Lost reply')).toHaveLength(1);
  });

  it('checks the length before sending and shows a counter near the limit', async () => {
    const repository = withHistory();
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');

    await act(async () => {
      fireEvent.changeText(screen.getByTestId('ride-chat-input'), 'x'.repeat(950));
    });
    expect(screen.getByTestId('ride-chat-counter')).toHaveTextContent('950 / 1,000');
    await typeAndSend('x'.repeat(1001));
    expect(screen.getByText('Messages can be up to 1,000 characters.')).toBeOnTheScreen();
    expect(repository.send).not.toHaveBeenCalled();
    // Characters, not UTF-16 units: 1,000 emoji are allowed.
    await typeAndSend('🚕'.repeat(1000));
    expect(repository.send).toHaveBeenCalledTimes(1);
  });

  it('fetches new messages when a signal arrives, and ignores other rides', async () => {
    const repository = withHistory();
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    repository.listMessages.mockClear();

    await act(async () => repository.emit({ event: 'message', rideId: 'another-ride', seq: 9 }));
    expect(repository.listMessages).not.toHaveBeenCalled();

    repository.listMessages.mockResolvedValueOnce({
      ok: true,
      data: [chatMessage({ seq: 6, body: 'Cab is here' })],
    });
    await act(async () => repository.emit({ event: 'message', rideId: CHAT_RIDE_ID, seq: 6 }));
    expect(await screen.findByText('Cab is here')).toBeOnTheScreen();
    expect(repository.listMessages).toHaveBeenCalledWith(CHAT_RIDE_ID, { after: 5 });
    await waitFor(() => expect(repository.markRead).toHaveBeenLastCalledWith(CHAT_RIDE_ID, 6));
  });

  it('catches up after reconnecting', async () => {
    const repository = withHistory();
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await act(async () => repository.connect('down'));
    expect(screen.getByTestId('ride-chat-reconnecting')).toBeOnTheScreen();
    repository.listMessages.mockResolvedValueOnce({
      ok: true,
      data: [chatMessage({ seq: 6, body: 'Sent while away' })],
    });
    await act(async () => repository.connect('live'));
    expect(await screen.findByText('Sent while away')).toBeOnTheScreen();
    expect(screen.queryByTestId('ride-chat-reconnecting')).not.toBeOnTheScreen();
  });

  it('clears every message as soon as access is lost while the chat is open', async () => {
    const repository = withHistory();
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');

    repository.getSummary.mockResolvedValue({ ok: true, data: { canRead: false } });
    repository.listMessages.mockResolvedValue({ ok: false, error: chatError('noAccess') });
    await act(async () => repository.emit({ event: 'access', rideId: CHAT_RIDE_ID, seq: 6 }));

    expect(await screen.findByTestId('ride-chat-no-access')).toBeOnTheScreen();
    expect(screen.queryByText('Meet at gate 1')).not.toBeOnTheScreen();
    expect(screen.queryByText('On my way')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('ride-chat-input')).not.toBeOnTheScreen();
  });

  it('clears the chat when a send is refused for lack of access', async () => {
    const repository = withHistory();
    repository.send.mockResolvedValueOnce({ ok: false, error: chatError('noAccess') });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await typeAndSend('Hello?');
    expect(await screen.findByTestId('ride-chat-no-access')).toBeOnTheScreen();
    expect(screen.queryByText('Meet at gate 1')).not.toBeOnTheScreen();
  });

  it('shows no messages to someone without access', async () => {
    const repository = fakeChatRepository({
      getSummary: jest.fn(async () => ({ ok: true as const, data: { canRead: false as const } })),
      listMessages: jest.fn(async () => ({ ok: false as const, error: chatError('noAccess') })),
    });
    await renderChat(repository);
    expect(await screen.findByTestId('ride-chat-no-access')).toBeOnTheScreen();
    expect(repository.subscribe).not.toHaveBeenCalled();
  });

  it('a closed chat shows the exact notice, keeps the history and has no composer', async () => {
    const repository = withHistory();
    repository.getSummary.mockResolvedValue({
      ok: true,
      data: openSummary({
        canSend: false,
        closeReason: 'completed',
        deleteOn: new Date('2027-01-02T09:00:00+05:30'),
        lastSeq: 5,
      }),
    });
    await renderChat(repository);
    expect(await screen.findByTestId('ride-chat-closed')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'This ride is over, so the chat is closed. Messages will be deleted on 2 January 2027.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('Meet at gate 1')).toBeOnTheScreen();
    expect(screen.queryByTestId('ride-chat-input')).not.toBeOnTheScreen();
  });

  it('explains a chat closed by the 30-day rule', async () => {
    const repository = withHistory();
    repository.getSummary.mockResolvedValue({
      ok: true,
      data: openSummary({
        canSend: false,
        closeReason: 'expired',
        deleteOn: new Date('2027-01-12T09:00:00+05:30'),
      }),
    });
    await renderChat(repository);
    expect(await screen.findByTestId('ride-chat-closed')).toBeOnTheScreen();
    expect(
      screen.getByText(
        "This chat is closed because the ride's departure was over 30 days ago. Messages will be deleted on 12 January 2027.",
      ),
    ).toBeOnTheScreen();
  });

  it('switches to the closed notice when a send finds the chat closed', async () => {
    const repository = withHistory();
    repository.send.mockResolvedValueOnce({ ok: false, error: chatError('closed') });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    repository.getSummary.mockResolvedValue({
      ok: true,
      data: openSummary({
        canSend: false,
        closeReason: 'cancelled',
        deleteOn: new Date('2027-01-02T09:00:00+05:30'),
      }),
    });
    await typeAndSend('Too late');
    expect(await screen.findByTestId('ride-chat-closed')).toBeOnTheScreen();
    expect(screen.getByTestId('ride-chat-failed')).toHaveTextContent(
      /Not sent\. This chat is closed/,
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen();
  });

  it('loads earlier messages when scrolling up', async () => {
    const page = Array.from({ length: RIDE_MESSAGE_PAGE }, (_, i) =>
      chatMessage({ seq: 51 + i, body: `Message ${51 + i}` }),
    );
    const repository = withHistory(page);
    repository.listMessages.mockImplementation(async (_rideId, p) =>
      p?.before === 51
        ? { ok: true, data: [chatMessage({ seq: 50, body: 'An older message' })] }
        : { ok: true, data: p?.after !== undefined ? [] : page },
    );
    await renderChat(repository);
    await act(async () => {
      fireEvent.press(await screen.findByTestId('ride-chat-older'));
    });
    expect(repository.listMessages).toHaveBeenCalledWith(CHAT_RIDE_ID, { before: 51 });
    // The list renders only the rows near the screen, so check what it was given.
    await waitFor(() =>
      expect(screen.getByTestId('ride-chat-messages').props.data).toHaveLength(51),
    );
    expect(screen.getByTestId('ride-chat-messages').props.data.at(-1).message.body).toBe(
      'An older message',
    );
  });

  it('shows an error with Try again when the chat doesn’t load', async () => {
    const repository = fakeChatRepository({
      listMessages: jest
        .fn()
        .mockResolvedValueOnce({ ok: false, error: chatError('offline') })
        .mockResolvedValue({ ok: true, data: HISTORY }),
    });
    await renderChat(repository);
    expect(await screen.findByText('The chat didn’t load')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('Meet at gate 1')).toBeOnTheScreen();
  });

  it('closes the live-update channel when the screen closes', async () => {
    const repository = withHistory();
    const view = await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await waitFor(() => expect(repository.subscriptions).toHaveLength(1));
    await act(async () => view.unmount());
    expect(repository.subscriptions[0]?.closed).toBe(true);
  });

  it('shows links and markup as plain text', async () => {
    const repository = withHistory([
      chatMessage({ seq: 1, body: 'https://example.com <b>pay here</b>' }),
    ]);
    await renderChat(repository);
    expect(await screen.findByText('https://example.com <b>pay here</b>')).toBeOnTheScreen();
  });
});

describe('RideChatScreen safety (VROAM-21 part 2)', () => {
  const AMY_ID = '00000000-0000-4000-8000-0000000000a2';
  const amysMessage = chatMessage({
    seq: 6,
    senderId: AMY_ID,
    senderName: 'Amy Das',
    senderIsCreator: false,
    body: 'Send me ₹500 first',
  });

  it('asks for the chat rules before the first message, then sends it', async () => {
    const repository = withHistory();
    repository.getSummary.mockResolvedValue({
      ok: true,
      data: openSummary({ lastSeq: 5, termsAccepted: false }),
    });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');

    await typeAndSend('Hello everyone');
    expect(await screen.findByTestId('ride-chat-terms')).toHaveTextContent(
      /Never share your UPI PIN, OTP or passwords/,
    );
    expect(repository.send).not.toHaveBeenCalled();
    expect(screen.getByTestId('ride-chat-input')).toHaveProp('value', 'Hello everyone');

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Agree and send' }));
    });
    expect(repository.acceptTerms).toHaveBeenCalledWith('ride-chat-2026-12');
    expect(repository.send).toHaveBeenCalledWith(
      CHAT_RIDE_ID,
      expect.any(String),
      'Hello everyone',
    );
    expect(screen.getByTestId('ride-chat-input')).toHaveProp('value', '');
  });

  it('keeps the text when the rules are cancelled', async () => {
    const repository = withHistory();
    repository.getSummary.mockResolvedValue({
      ok: true,
      data: openSummary({ lastSeq: 5, termsAccepted: false }),
    });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await typeAndSend('Hello');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(repository.acceptTerms).not.toHaveBeenCalled();
    expect(repository.send).not.toHaveBeenCalled();
    expect(screen.getByTestId('ride-chat-input')).toHaveProp('value', 'Hello');
  });

  it('shows hidden and removed messages without their text and leaves out blocked ones', async () => {
    const repository = withHistory([
      chatMessage({ seq: 1, state: 'hidden', body: null }),
      chatMessage({ seq: 2, state: 'removed', body: null, senderName: 'Deleted user' }),
      chatMessage({ seq: 3, state: 'blocked', body: null, senderName: 'Amy Das' }),
      chatMessage({ seq: 4, body: 'Visible' }),
    ]);
    await renderChat(repository);
    expect(await screen.findByText('Visible')).toBeOnTheScreen();
    expect(screen.getByText('This message was hidden by VROAM staff.')).toBeOnTheScreen();
    expect(screen.getByText('This message was removed.')).toBeOnTheScreen();
    expect(screen.getAllByTestId('ride-chat-message')).toHaveLength(3);
    expect(screen.queryByText('Amy Das')).toBeNull();
  });

  it('reports a message with a reason and optional details', async () => {
    const repository = withHistory([...HISTORY, amysMessage]);
    await renderChat(repository);
    await act(async () => {
      fireEvent(await screen.findByLabelText(/^Amy Das, .*Send me ₹500 first$/), 'longPress');
    });
    expect(screen.getByTestId('ride-chat-message-actions')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Report message' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    });
    expect(screen.getByText('Choose a reason.')).toBeOnTheScreen();
    expect(repository.report).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Spam or a scam' }));
      fireEvent.changeText(screen.getByTestId('ride-chat-report-details'), 'Asked for money');
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    });
    expect(repository.report).toHaveBeenCalledWith({
      rideId: CHAT_RIDE_ID,
      messageId: 'm-6',
      reason: 'spam_scam',
      details: 'Asked for money',
    });
    expect(await screen.findByTestId('ride-chat-report-sent')).toBeOnTheScreen();
  });

  it('reports a person', async () => {
    const repository = withHistory([...HISTORY, amysMessage]);
    await renderChat(repository);
    await act(async () => {
      fireEvent(await screen.findByLabelText(/^Amy Das, /), 'longPress');
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Report Amy Das' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Harassment or bullying' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    });
    expect(repository.report).toHaveBeenCalledWith({
      rideId: CHAT_RIDE_ID,
      userId: AMY_ID,
      reason: 'harassment',
      details: '',
    });
  });

  it('explains blocking before blocking, then fetches the messages again', async () => {
    const repository = withHistory([...HISTORY, amysMessage]);
    await renderChat(repository);
    await act(async () => {
      fireEvent(await screen.findByLabelText(/^Amy Das, /), 'longPress');
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Block Amy Das' }));
    });
    expect(screen.getByText('Block Amy Das?')).toBeOnTheScreen();
    expect(
      screen.getByText(/doesn’t remove them from this ride.*you can leave the ride/),
    ).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Block' }));
    });
    expect(repository.setBlocked).toHaveBeenCalledWith(AMY_ID, true);
    await waitFor(() =>
      expect(repository.listMessages).toHaveBeenCalledWith(CHAT_RIDE_ID, { after: 0 }),
    );
  });

  it('mutes the chat and unblocks people from Chat options', async () => {
    const repository = withHistory();
    repository.listBlocked.mockResolvedValue({
      ok: true,
      data: [{ userId: AMY_ID, displayName: 'Amy Das' }],
    });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await act(async () => {
      fireEvent.press(screen.getByTestId('ride-chat-options-button'));
    });
    expect(await screen.findByText('Amy Das')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByTestId('ride-chat-mute'));
    });
    expect(repository.setMuted).toHaveBeenCalledWith(CHAT_RIDE_ID, true);
    expect(await screen.findByRole('button', { name: 'Unmute this chat' })).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Unblock' }));
    });
    expect(repository.setBlocked).toHaveBeenCalledWith(AMY_ID, false);
    expect(await screen.findByText('You haven’t blocked anyone.')).toBeOnTheScreen();
  });

  it('fetches every shown message again when staff hide one', async () => {
    const repository = withHistory();
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await waitFor(() => expect(repository.subscriptions).toHaveLength(1));
    await act(async () => repository.emit({ event: 'refresh', rideId: CHAT_RIDE_ID, seq: 5 }));
    await waitFor(() =>
      expect(repository.listMessages).toHaveBeenCalledWith(CHAT_RIDE_ID, { after: 0 }),
    );
  });

  it('tells the database the chat is open, and that it closed', async () => {
    const repository = withHistory();
    const view = await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await waitFor(() => expect(repository.setViewing).toHaveBeenCalledWith(CHAT_RIDE_ID, true));
    await act(async () => view.unmount());
    expect(repository.setViewing).toHaveBeenLastCalledWith(CHAT_RIDE_ID, false);
  });

  it('shows the rate limit and account restrictions on an unsent message', async () => {
    const repository = withHistory();
    repository.send
      .mockResolvedValueOnce({ ok: false, error: chatError('rateLimitMinute') })
      .mockResolvedValueOnce({ ok: false, error: chatError('restricted') });
    await renderChat(repository);
    await screen.findByText('Meet at gate 1');
    await typeAndSend('One');
    expect(await screen.findByTestId('ride-chat-failed')).toHaveTextContent(/Wait a minute/);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    });
    await typeAndSend('Two');
    expect(await screen.findByTestId('ride-chat-failed')).toHaveTextContent(/can’t send messages/);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
