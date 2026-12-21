import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { normalizedSearch, type RideFilters } from './rideFilters';
import type { FeedCursor, FeedRide, RideError } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';

export type RideFeedState =
  | { status: 'loading' }
  | { status: 'error'; error: RideError }
  | {
      status: 'ready';
      rides: FeedRide[];
      nextCursor: FeedCursor | null;
      refreshing: boolean;
      /** A refresh failed; the rides shown are from the last successful load. */
      refreshError: RideError | null;
      loadingMore: boolean;
      moreError: RideError | null;
    };

type Ready = Extract<RideFeedState, { status: 'ready' }>;

const feedKey = (communityId: string, f: RideFilters) =>
  JSON.stringify([communityId, normalizedSearch(f.search), f.day, f.rideType, f.minSeats]);

const firstPage = (rides: FeedRide[], nextCursor: FeedCursor | null): Ready => ({
  status: 'ready',
  rides,
  nextCursor,
  refreshing: false,
  refreshError: null,
  loadingMore: false,
  moreError: null,
});

/**
 * One community's ride feed for the given filters: first page on mount and whenever the
 * filters change, pull-to-refresh that keeps the current rides if it fails (offline), and
 * keyset "load more". Responses for an older community/filter combination are ignored.
 */
export function useCommunityRideFeed(communityId: string, filters: RideFilters) {
  const repository = useRidesRepository();
  const key = feedKey(communityId, filters);
  const [stored, setStored] = useState<{ key: string; state: RideFeedState } | null>(null);
  const generation = useRef(0);
  const state = useMemo<RideFeedState>(
    () => (stored?.key === key ? stored.state : { status: 'loading' }),
    [stored, key],
  );

  /** Applies `update` only if the stored state still belongs to this key and is ready. */
  const patchReady = useCallback((forKey: string, update: (ready: Ready) => RideFeedState) => {
    setStored((prev) =>
      prev?.key === forKey && prev.state.status === 'ready'
        ? { key: forKey, state: update(prev.state) }
        : prev,
    );
  }, []);

  const fetchFirst = useCallback(
    async (mode: 'replace' | 'refresh') => {
      const current = ++generation.current;
      const result = await repository.listCommunityRides(communityId, filters, null);
      if (current !== generation.current) return;
      setStored((prev) => {
        if (result.ok) return { key, state: firstPage(result.data.rides, result.data.nextCursor) };
        if (mode === 'refresh' && prev?.key === key && prev.state.status === 'ready') {
          // Offline/failed refresh: keep showing the last rides and say they may be stale.
          return {
            key,
            state: {
              ...prev.state,
              refreshing: false,
              loadingMore: false,
              refreshError: result.error,
            },
          };
        }
        return { key, state: { status: 'error', error: result.error } };
      });
    },
    [repository, communityId, filters, key],
  );

  useEffect(() => {
    void fetchFirst('replace');
  }, [fetchFirst]);

  const retry = useCallback(() => {
    setStored(null);
    void fetchFirst('replace');
  }, [fetchFirst]);

  const refresh = useCallback(() => {
    if (state.status !== 'ready') {
      retry();
      return;
    }
    if (state.refreshing) return;
    patchReady(key, (ready) => ({ ...ready, refreshing: true }));
    void fetchFirst('refresh');
  }, [state, key, retry, patchReady, fetchFirst]);

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || !state.nextCursor || state.loadingMore || state.refreshing) {
      return;
    }
    const current = generation.current;
    const cursor = state.nextCursor;
    patchReady(key, (ready) => ({ ...ready, loadingMore: true, moreError: null }));
    const result = await repository.listCommunityRides(communityId, filters, cursor);
    if (current !== generation.current) return;
    patchReady(key, (ready) => {
      if (!result.ok) return { ...ready, loadingMore: false, moreError: result.error };
      const seen = new Set(ready.rides.map((ride) => ride.id));
      return {
        ...ready,
        rides: [...ready.rides, ...result.data.rides.filter((ride) => !seen.has(ride.id))],
        nextCursor: result.data.nextCursor,
        loadingMore: false,
        moreError: null,
      };
    });
  }, [state, key, repository, communityId, filters, patchReady]);

  return { state, retry, refresh, loadMore };
}
