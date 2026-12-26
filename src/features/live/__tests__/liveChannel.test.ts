import type { SupabaseClient } from '@supabase/supabase-js';

import { createChatRepository } from '../../chat/chatRepository';
import { createLiveRepository } from '../liveRepository';
import { parseLiveSignal } from '../liveSignals';
import { listenOnUserChannel, userChannelTopic } from '../userChannel';

type BroadcastHandler = (message: { event?: unknown; payload?: unknown }) => void;

interface FakeChannel {
  on: jest.Mock<FakeChannel, [string, unknown, BroadcastHandler]>;
  subscribe: jest.Mock<FakeChannel, [(status: string) => void]>;
}

function fakeClient() {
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
  const mock = {
    rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
    realtime: { setAuth: jest.fn().mockResolvedValue(undefined) },
    channel: jest.fn(() => channel),
    removeChannel: jest.fn().mockResolvedValue('ok'),
  };
  return {
    client: mock as unknown as SupabaseClient,
    mock,
    channel,
    broadcast: (event: string, payload: unknown) => handler?.({ event, payload }),
    status: (s: string) => onStatus?.(s),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const RIDE = '3f2a9c10-0000-4000-8000-000000000001';
const COMMUNITY = '3f2a9c10-0000-4000-8000-000000000002';
const NOTE = '3f2a9c10-0000-4000-8000-000000000003';

describe('parseLiveSignal (VROAM-25)', () => {
  it('reads ids only and ignores anything malformed', () => {
    expect(parseLiveSignal('notification', { id: NOTE })).toEqual({
      kind: 'notification',
      id: NOTE,
    });
    expect(parseLiveSignal('ride', { rideId: RIDE })).toEqual({ kind: 'ride', rideId: RIDE });
    expect(parseLiveSignal('feed', { communityId: COMMUNITY })).toEqual({
      kind: 'feed',
      communityId: COMMUNITY,
    });
    expect(parseLiveSignal('message', { rideId: RIDE, seq: 4 })).toEqual({
      kind: 'chat',
      rideId: RIDE,
      seq: 4,
    });
    expect(parseLiveSignal('ride', { rideId: 'not-a-uuid' })).toBeNull();
    expect(parseLiveSignal('message', { rideId: RIDE, seq: 0 })).toBeNull();
    expect(parseLiveSignal('access', { rideId: RIDE, seq: 1 })).toBeNull();
    expect(parseLiveSignal('typing', { rideId: RIDE })).toBeNull();
    expect(parseLiveSignal('ride', null)).toBeNull();
  });
});

describe('one channel per person, shared by chat and live updates (VROAM-25)', () => {
  it('joins once, gives a late listener the current state and leaves with the last listener', async () => {
    const { client, mock, channel, broadcast, status } = fakeClient();
    const chatSignals = jest.fn();
    const liveSignals = jest.fn();
    const liveConnection = jest.fn();

    const chat = createChatRepository(client).subscribe('u1', chatSignals, jest.fn());
    await flush();
    status('SUBSCRIBED');
    const live = createLiveRepository(client).subscribe('u1', liveSignals, liveConnection);

    expect(mock.channel).toHaveBeenCalledTimes(1);
    expect(mock.channel).toHaveBeenCalledWith(userChannelTopic('u1'), {
      config: { private: true },
    });
    expect(liveConnection).toHaveBeenCalledWith('live');

    broadcast('message', { rideId: RIDE, seq: 2 });
    broadcast('ride', { rideId: RIDE });
    expect(chatSignals).toHaveBeenCalledTimes(1);
    expect(liveSignals.mock.calls).toEqual([
      [{ kind: 'chat', rideId: RIDE, seq: 2 }],
      [{ kind: 'ride', rideId: RIDE }],
    ]);

    chat.close();
    expect(mock.removeChannel).not.toHaveBeenCalled();
    broadcast('ride', { rideId: RIDE });
    expect(liveSignals).toHaveBeenCalledTimes(3);
    live.close();
    live.close();
    expect(mock.removeChannel).toHaveBeenCalledTimes(1);
    expect(mock.removeChannel).toHaveBeenCalledWith(channel);
  });

  it('opens a new channel after everyone left, and never joins when closed before the token', async () => {
    const { client, mock } = fakeClient();
    const first = listenOnUserChannel(client, 'u2', {
      onEvent: jest.fn(),
      onConnection: jest.fn(),
    });
    first.close();
    await flush();
    expect(mock.channel).not.toHaveBeenCalled();

    const second = listenOnUserChannel(client, 'u2', {
      onEvent: jest.fn(),
      onConnection: jest.fn(),
    });
    await flush();
    expect(mock.channel).toHaveBeenCalledTimes(1);
    second.close();
    expect(mock.removeChannel).toHaveBeenCalledTimes(1);
  });

  it('reports a channel that could not join, and a heartbeat that failed', async () => {
    const { client, mock, status } = fakeClient();
    const onConnection = jest.fn();
    const live = createLiveRepository(client);
    const subscription = live.subscribe('u3', jest.fn(), onConnection);
    await flush();
    status('CHANNEL_ERROR');
    expect(onConnection).toHaveBeenLastCalledWith('down');
    subscription.close();

    await expect(live.setViewing('ride', RIDE, true)).resolves.toBe(true);
    expect(mock.rpc).toHaveBeenCalledWith('set_live_viewing', {
      p_kind: 'ride',
      p_target_id: RIDE,
      p_viewing: true,
    });
    mock.rpc.mockResolvedValueOnce({ data: null, error: { code: 'VRR10', message: 'x' } });
    await expect(live.setViewing('feed', COMMUNITY, false)).resolves.toBe(false);
  });
});
