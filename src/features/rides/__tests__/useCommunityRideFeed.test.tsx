import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeRidesRepository, feedRide } from '../../../../jest/rideFixtures';
import { noFilters, type RideFilters } from '../rideFilters';
import type { FeedPage, RideResult, RidesRepository } from '../ridesRepository';
import { RidesRepositoryProvider } from '../RidesProvider';
import { useCommunityRideFeed } from '../useCommunityRideFeed';

const ok = (data: FeedPage): RideResult<FeedPage> => ({ ok: true, data });
const offline: RideResult<FeedPage> = {
  ok: false,
  error: { kind: 'offline', message: 'Offline.' },
};
const cursor = { afterDeparture: '2026-12-22T02:15:00.123456+00:00', afterId: 'r1' };

const renderFeed = (repository: RidesRepository, filters: RideFilters = noFilters) =>
  renderHook(({ f }: { f: RideFilters }) => useCommunityRideFeed('c1', f), {
    initialProps: { f: filters },
    wrapper: ({ children }: { children: ReactNode }) => (
      <RidesRepositoryProvider repository={repository}>{children}</RidesRepositoryProvider>
    ),
  });

describe('useCommunityRideFeed', () => {
  it('keeps the last rides and flags them as stale when a refresh fails', async () => {
    const list = jest
      .fn()
      .mockResolvedValueOnce(ok({ rides: [feedRide({ id: 'r1' })], nextCursor: null }))
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(ok({ rides: [feedRide({ id: 'r2' })], nextCursor: null }));
    const { result } = await renderFeed(fakeRidesRepository({ listCommunityRides: list }));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));

    await act(async () => result.current.refresh());
    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        status: 'ready',
        refreshing: false,
        refreshError: { kind: 'offline' },
        rides: [{ id: 'r1' }],
      }),
    );

    await act(async () => result.current.refresh());
    await waitFor(() =>
      expect(result.current.state).toMatchObject({ refreshError: null, rides: [{ id: 'r2' }] }),
    );
  });

  it('loads the next page with the cursor and skips rides already shown', async () => {
    const list = jest
      .fn()
      .mockResolvedValueOnce(ok({ rides: [feedRide({ id: 'r1' })], nextCursor: cursor }))
      .mockResolvedValueOnce(
        ok({ rides: [feedRide({ id: 'r1' }), feedRide({ id: 'r2' })], nextCursor: null }),
      );
    const { result } = await renderFeed(fakeRidesRepository({ listCommunityRides: list }));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));

    await act(async () => result.current.loadMore());
    expect(list).toHaveBeenLastCalledWith('c1', noFilters, cursor);
    expect(result.current.state).toMatchObject({
      rides: [{ id: 'r1' }, { id: 'r2' }],
      nextCursor: null,
    });

    await act(async () => result.current.loadMore());
    expect(list).toHaveBeenCalledTimes(2); // no cursor, nothing more to load
  });

  it('keeps loaded rides and reports a failed next page', async () => {
    const list = jest
      .fn()
      .mockResolvedValueOnce(ok({ rides: [feedRide({ id: 'r1' })], nextCursor: cursor }))
      .mockResolvedValueOnce(offline);
    const { result } = await renderFeed(fakeRidesRepository({ listCommunityRides: list }));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));

    await act(async () => result.current.loadMore());
    expect(result.current.state).toMatchObject({
      rides: [{ id: 'r1' }],
      nextCursor: cursor,
      loadingMore: false,
      moreError: { kind: 'offline' },
    });
  });

  it('shows loading for new filters and ignores a late answer for the old ones', async () => {
    let finishOld: (value: RideResult<FeedPage>) => void = () => {};
    const list = jest
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)))
      .mockResolvedValueOnce(ok({ rides: [feedRide({ id: 'new' })], nextCursor: null }));
    const { result, rerender } = await renderFeed(
      fakeRidesRepository({ listCommunityRides: list }),
    );

    await rerender({ f: { ...noFilters, search: 'Andheri' } });
    await waitFor(() => expect(result.current.state).toMatchObject({ rides: [{ id: 'new' }] }));
    await act(async () => finishOld(ok({ rides: [feedRide({ id: 'old' })], nextCursor: null })));
    expect(result.current.state).toMatchObject({ rides: [{ id: 'new' }] });
  });

  it('shows an error on first load and recovers on retry', async () => {
    const list = jest
      .fn()
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(ok({ rides: [], nextCursor: null }));
    const { result } = await renderFeed(fakeRidesRepository({ listCommunityRides: list }));
    await waitFor(() => expect(result.current.state.status).toBe('error'));

    await act(async () => result.current.retry());
    await waitFor(() => expect(result.current.state).toMatchObject({ status: 'ready', rides: [] }));
  });
});
