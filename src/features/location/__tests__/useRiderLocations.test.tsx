import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { fakeLocationRepository, riderLocation } from '../../../../jest/locationFixtures';
import { LocationRepositoryProvider } from '../LocationProvider';
import type { LocationRepository } from '../locationRepository';
import { RIDER_REFRESH_MS, useRiderLocations } from '../useRiderLocations';

type Props = { rideId: string | null; refreshKey: string; active: boolean; poll: boolean };

const render = (repository: LocationRepository | null, initial: Props) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LocationRepositoryProvider repository={repository}>{children}</LocationRepositoryProvider>
  );
  return renderHook(
    ({ rideId, refreshKey, active, poll }: Props) =>
      useRiderLocations(rideId, refreshKey, { active, poll }),
    { initialProps: initial, wrapper },
  );
};

const on: Props = { rideId: 'r1', refreshKey: 'k1', active: true, poll: false };

describe('useRiderLocations', () => {
  it('loads the riders the database shares', async () => {
    const repository = fakeLocationRepository({
      listRiderLocations: jest.fn().mockResolvedValue({ ok: true, data: [riderLocation()] }),
    });
    const { result } = await render(repository, on);
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(repository.listRiderLocations).toHaveBeenCalledWith('r1');
  });

  it('drops the previous riders when the ride changes, and on a failed read', async () => {
    const repository = fakeLocationRepository({
      listRiderLocations: jest
        .fn()
        .mockResolvedValueOnce({ ok: true, data: [riderLocation()] })
        .mockReturnValueOnce(new Promise(() => undefined))
        .mockResolvedValue({ ok: false, error: { kind: 'offline', message: 'Offline' } }),
    });
    const { result, rerender } = await render(repository, on);
    await waitFor(() => expect(result.current.state.status).toBe('ready'));

    await rerender({ ...on, refreshKey: 'k2' });
    expect(result.current.state).toEqual({ status: 'loading' });

    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.state.status).toBe('error'));
    expect(result.current.state).not.toHaveProperty('riders');
  });

  it('does nothing while inactive or without maps', async () => {
    const repository = fakeLocationRepository();
    const { result } = await render(repository, { ...on, active: false });
    expect(result.current.state).toEqual({ status: 'off' });
    expect(repository.listRiderLocations).not.toHaveBeenCalled();
    const noMaps = await render(null, on);
    expect(noMaps.result.current.state).toEqual({ status: 'off' });
  });

  it('re-reads on a timer while polling and when the app returns to the foreground', async () => {
    jest.useFakeTimers();
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    });
    try {
      const repository = fakeLocationRepository();
      await render(repository, { ...on, poll: true });
      await waitFor(() => expect(repository.listRiderLocations).toHaveBeenCalledTimes(1));
      await act(async () => {
        jest.advanceTimersByTime(RIDER_REFRESH_MS);
      });
      await waitFor(() => expect(repository.listRiderLocations).toHaveBeenCalledTimes(2));
      await act(async () => listeners.forEach((listener) => listener('active')));
      await waitFor(() => expect(repository.listRiderLocations).toHaveBeenCalledTimes(3));
    } finally {
      spy.mockRestore();
      jest.useRealTimers();
    }
  });
});
