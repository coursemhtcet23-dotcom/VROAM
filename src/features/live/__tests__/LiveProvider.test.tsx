import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import type { LiveRepository } from '../liveRepository';
import type { LiveSignal } from '../liveSignals';
import {
  LIVE_RELOAD_DELAY_MS,
  LIVE_VIEWING_HEARTBEAT_MS,
  LiveProvider,
  useLive,
  useLiveRefresh,
  type LiveTopics,
} from '../LiveProvider';
import type { ChannelConnection } from '../../../platform/backend';

const RIDE = '3f2a9c10-0000-4000-8000-000000000001';
const OTHER_RIDE = '3f2a9c10-0000-4000-8000-000000000009';
const COMMUNITY = '3f2a9c10-0000-4000-8000-000000000002';

function fakeRepository() {
  const open: {
    onSignal: (signal: LiveSignal) => void;
    onConnection: (state: ChannelConnection) => void;
    close: jest.Mock;
  }[] = [];
  const repository: jest.Mocked<LiveRepository> = {
    subscribe: jest.fn((_userId, onSignal, onConnection) => {
      const close = jest.fn();
      open.push({ onSignal, onConnection, close });
      return { close };
    }),
    setViewing: jest.fn().mockResolvedValue(true),
  };
  const latest = () => open[open.length - 1]!;
  return {
    repository,
    open,
    signal: (s: LiveSignal) => act(() => latest().onSignal(s)),
    connect: (state: ChannelConnection = 'live') => act(() => latest().onConnection(state)),
  };
}

let appStateListener: ((state: AppStateStatus) => void) | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function Screen({ topics, onRefresh }: { topics: LiveTopics; onRefresh: () => void }) {
  useLiveRefresh(topics, onRefresh);
  return null;
}

function Connection({ onValue }: { onValue: (value: string) => void }) {
  onValue(useLive().connection);
  return null;
}

const wrap = (repository: LiveRepository | null, userId: string | null, children: ReactNode) => (
  <LiveProvider repository={repository} userId={userId}>
    {children}
  </LiveProvider>
);

describe('LiveProvider (VROAM-25)', () => {
  it('listens while signed in and in the foreground, closes in the background and on sign-out', async () => {
    const fake = fakeRepository();
    const states: string[] = [];
    const view = await render(
      wrap(fake.repository, 'u1', <Connection onValue={(v) => states.push(v)} />),
    );
    expect(fake.repository.subscribe).toHaveBeenCalledWith(
      'u1',
      expect.any(Function),
      expect.any(Function),
    );
    await fake.connect('live');
    expect(states.at(-1)).toBe('live');

    await act(() => appStateListener?.('background'));
    expect(fake.open[0]!.close).toHaveBeenCalled();
    expect(states.at(-1)).toBe('off');
    await act(() => appStateListener?.('inactive'));
    expect(fake.repository.subscribe).toHaveBeenCalledTimes(2);

    await view.rerender(
      wrap(fake.repository, null, <Connection onValue={(v) => states.push(v)} />),
    );
    expect(fake.open[1]!.close).toHaveBeenCalled();
    expect(states.at(-1)).toBe('off');
  });

  it('groups quick signals into one reload and ignores other rides and chat messages', async () => {
    const fake = fakeRepository();
    const onRefresh = jest.fn();
    await render(
      wrap(fake.repository, 'u1', <Screen topics={{ rideId: RIDE }} onRefresh={onRefresh} />),
    );
    await fake.connect('live');
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    onRefresh.mockClear(); // the reconnect reload

    await fake.signal({ kind: 'ride', rideId: RIDE });
    await fake.signal({ kind: 'ride', rideId: RIDE });
    await fake.signal({ kind: 'notification', id: 'n1' });
    await fake.signal({ kind: 'ride', rideId: OTHER_RIDE });
    await fake.signal({ kind: 'chat', rideId: RIDE, seq: 3 });
    expect(onRefresh).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await fake.signal({ kind: 'ride', rideId: OTHER_RIDE });
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('reloads after a reconnect and a return from the background', async () => {
    const fake = fakeRepository();
    const onRefresh = jest.fn();
    await render(
      wrap(
        fake.repository,
        'u1',
        <Screen topics={{ communityId: COMMUNITY }} onRefresh={onRefresh} />,
      ),
    );
    await fake.connect('live');
    await fake.connect('down');
    await fake.connect('live');
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await act(() => appStateListener?.('background'));
    await act(() => appStateListener?.('active'));
    await fake.connect('live');
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    expect(onRefresh).toHaveBeenCalledTimes(2);

    await fake.signal({ kind: 'feed', communityId: COMMUNITY });
    await act(() => jest.advanceTimersByTime(LIVE_RELOAD_DELAY_MS));
    expect(onRefresh).toHaveBeenCalledTimes(3);
  });

  it('sends one heartbeat per open screen, every minute, and stops after the last one closes', async () => {
    const fake = fakeRepository();
    const view = await render(
      wrap(
        fake.repository,
        'u1',
        <>
          <Screen topics={{ rideId: RIDE }} onRefresh={jest.fn()} />
          <Screen topics={{ rideId: RIDE }} onRefresh={jest.fn()} />
        </>,
      ),
    );
    const calls = () => fake.repository.setViewing.mock.calls.filter(([, id]) => id === RIDE);
    expect(calls().filter(([, , on]) => on)).not.toHaveLength(0);
    const before = calls().length;
    await act(() => jest.advanceTimersByTime(LIVE_VIEWING_HEARTBEAT_MS));
    expect(calls().length).toBe(before + 1);

    await view.rerender(
      wrap(fake.repository, 'u1', <Screen topics={{ rideId: RIDE }} onRefresh={jest.fn()} />),
    );
    expect(calls().some(([, , on]) => on === false)).toBe(false);
    await view.rerender(wrap(fake.repository, 'u1', null));
    expect(calls().at(-1)).toEqual(['ride', RIDE, false]);
  });

  it('does nothing while signed out', async () => {
    const onRefresh = jest.fn();
    await render(wrap(null, null, <Screen topics={{ rideId: RIDE }} onRefresh={onRefresh} />));
    await act(() => jest.advanceTimersByTime(LIVE_VIEWING_HEARTBEAT_MS));
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
