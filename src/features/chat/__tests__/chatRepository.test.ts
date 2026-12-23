import type { SupabaseClient } from '@supabase/supabase-js';

import { createChatRepository, rideChatTopic, toChatError } from '../chatRepository';

type BroadcastHandler = (message: { event?: unknown; payload?: unknown }) => void;

interface FakeChannel {
  on: jest.Mock<FakeChannel, [string, unknown, BroadcastHandler]>;
  subscribe: jest.Mock<FakeChannel, [(status: string) => void]>;
}

function fakeClient(rpcResult: { data: unknown; error: unknown } = { data: null, error: null }) {
  let handler: BroadcastHandler | null = null;
  let onStatus: ((status: string) => void) | null = null;
  const channel: FakeChannel = {
    on: jest.fn((_type: string, _filter: unknown, h: BroadcastHandler) => {
      handler = h;
      return channel;
    }),
    subscribe: jest.fn((cb: (status: string) => void) => {
      onStatus = cb;
      return channel;
    }),
  };
  const client = {
    rpc: jest.fn().mockResolvedValue(rpcResult),
    realtime: { setAuth: jest.fn().mockResolvedValue(undefined) },
    channel: jest.fn(() => channel),
    removeChannel: jest.fn().mockResolvedValue('ok'),
  };
  return {
    client: client as unknown as SupabaseClient,
    mock: client,
    channel,
    broadcast: (event: string, payload: unknown) => handler?.({ event, payload }),
    status: (s: string) => onStatus?.(s),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('chat repository', () => {
  it('maps database errors to chat errors', () => {
    expect(toChatError({ code: 'VRM01', message: '' }).error.kind).toBe('noAccess');
    expect(toChatError({ code: 'VRM02', message: '' }).error.kind).toBe('closed');
    expect(toChatError({ code: 'VRM03', message: '' }).error.kind).toBe('invalid');
    expect(toChatError({ code: '28000', message: '' }).error.kind).toBe('sessionExpired');
    expect(toChatError({ code: '', message: 'Network request failed' }).error.kind).toBe('offline');
    expect(toChatError({ code: 'XX000', message: 'boom' }).error.kind).toBe('unknown');
    // VROAM-21 part 2.
    expect(toChatError({ code: 'VRM04', message: '' }).error.kind).toBe('terms');
    expect(toChatError({ code: 'VRM05', message: '', hint: 'minute' }).error.kind).toBe(
      'rateLimitMinute',
    );
    expect(toChatError({ code: 'VRM05', message: '', hint: 'day' }).error.kind).toBe(
      'rateLimitDay',
    );
    expect(toChatError({ code: 'VRM06', message: '' }).error.kind).toBe('restricted');
    expect(toChatError({ code: 'VRM07', message: '' }).error.kind).toBe('cantBlock');
    expect(toChatError({ code: 'VRM08', message: '' }).error.kind).toBe('invalidReport');
  });

  it('calls the safety functions with their parameter names (VROAM-21)', async () => {
    const { client, mock } = fakeClient();
    const repository = createChatRepository(client);
    mock.rpc.mockResolvedValueOnce({ data: 'ride-chat-2026-12', error: null });
    await expect(repository.acceptTerms('ride-chat-2026-12')).resolves.toEqual({
      ok: true,
      data: 'ride-chat-2026-12',
    });
    expect(mock.rpc).toHaveBeenLastCalledWith('accept_ride_chat_terms', {
      p_version: 'ride-chat-2026-12',
    });
    mock.rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(repository.setMuted('r1', true)).resolves.toEqual({ ok: true, data: true });
    expect(mock.rpc).toHaveBeenLastCalledWith('set_ride_chat_muted', {
      p_ride_id: 'r1',
      p_muted: true,
    });
    mock.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(repository.setViewing('r1', false)).resolves.toEqual({
      ok: true,
      data: undefined,
    });
    expect(mock.rpc).toHaveBeenLastCalledWith('set_ride_chat_viewing', {
      p_ride_id: 'r1',
      p_viewing: false,
    });
    mock.rpc.mockResolvedValueOnce({ data: true, error: null });
    await repository.setBlocked('u2', true);
    expect(mock.rpc).toHaveBeenLastCalledWith('set_user_blocked', {
      p_user_id: 'u2',
      p_blocked: true,
    });
    mock.rpc.mockResolvedValueOnce({
      data: [{ user_id: 'u2', display_name: 'Amy Das', blocked_at: '2026-12-23T00:00:00Z' }],
      error: null,
    });
    await expect(repository.listBlocked()).resolves.toEqual({
      ok: true,
      data: [{ userId: 'u2', displayName: 'Amy Das' }],
    });
    mock.rpc.mockResolvedValueOnce({ data: 'rep-1', error: null });
    await expect(
      repository.report({ rideId: 'r1', messageId: 'm1', reason: 'spam_scam', details: '  ' }),
    ).resolves.toEqual({ ok: true, data: 'rep-1' });
    expect(mock.rpc).toHaveBeenLastCalledWith('report_ride_chat', {
      p_ride_id: 'r1',
      p_message_id: 'm1',
      p_reported_user_id: null,
      p_reason: 'spam_scam',
      p_details: null,
    });
    mock.rpc.mockResolvedValueOnce({ data: 'rep-2', error: null });
    await repository.report({ rideId: 'r1', userId: 'u2', reason: 'other', details: ' Rude ' });
    expect(mock.rpc).toHaveBeenLastCalledWith('report_ride_chat', {
      p_ride_id: 'r1',
      p_message_id: null,
      p_reported_user_id: 'u2',
      p_reason: 'other',
      p_details: 'Rude',
    });
  });

  it('calls the chat functions with their parameter names', async () => {
    const { client, mock } = fakeClient({
      data: [{ message_id: 'm1', seq: '7', created_at: '2026-12-23T00:00:00Z' }],
      error: null,
    });
    const repository = createChatRepository(client);
    await expect(repository.send('r1', 'c1', 'Hi')).resolves.toEqual({
      ok: true,
      data: { id: 'm1', seq: 7 },
    });
    expect(mock.rpc).toHaveBeenCalledWith('send_ride_message', {
      p_ride_id: 'r1',
      p_client_message_id: 'c1',
      p_body: 'Hi',
    });
    mock.rpc.mockResolvedValueOnce({ data: [], error: null });
    await repository.listMessages('r1', { after: 4 });
    expect(mock.rpc).toHaveBeenLastCalledWith('list_ride_messages', {
      p_ride_id: 'r1',
      p_after_seq: 4,
      p_before_seq: null,
      p_limit: 50,
    });
    mock.rpc.mockResolvedValueOnce({ data: 6, error: null });
    await expect(repository.markRead('r1', 6)).resolves.toEqual({ ok: true, data: 6 });
    expect(mock.rpc).toHaveBeenLastCalledWith('mark_ride_chat_read', { p_ride_id: 'r1', p_seq: 6 });
  });

  it('refuses a list with an unexpected row instead of showing part of it', async () => {
    const { client } = fakeClient({ data: [{ message_id: 'm1' }], error: null });
    const result = await createChatRepository(client).listMessages('r1');
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'unknown' }) });
  });

  it('listens only on the caller’s own private channel and passes on valid signals', async () => {
    const { client, mock, channel, broadcast, status } = fakeClient();
    const onSignal = jest.fn();
    const onConnection = jest.fn();
    const subscription = createChatRepository(client).subscribe('u1', onSignal, onConnection);
    await flush();

    expect(mock.realtime.setAuth).toHaveBeenCalled();
    expect(mock.channel).toHaveBeenCalledWith('ride-chat-user:u1', { config: { private: true } });
    expect(rideChatTopic('u1')).toBe('ride-chat-user:u1');
    expect(channel.on).toHaveBeenCalledWith('broadcast', { event: '*' }, expect.any(Function));

    status('SUBSCRIBED');
    expect(onConnection).toHaveBeenLastCalledWith('live');
    broadcast('message', { rideId: 'r1', seq: 3 });
    broadcast('message', { rideId: 'r1' });
    broadcast('typing', { rideId: 'r1', seq: 3 });
    expect(onSignal).toHaveBeenCalledTimes(1);
    expect(onSignal).toHaveBeenCalledWith({ event: 'message', rideId: 'r1', seq: 3 });
    status('CHANNEL_ERROR');
    expect(onConnection).toHaveBeenLastCalledWith('down');

    subscription.close();
    expect(mock.removeChannel).toHaveBeenCalledWith(channel);
  });

  it('never joins when closed before the token is set', async () => {
    const { client, mock } = fakeClient();
    const subscription = createChatRepository(client).subscribe('u1', jest.fn(), jest.fn());
    subscription.close();
    await flush();
    expect(mock.channel).not.toHaveBeenCalled();
  });
});
