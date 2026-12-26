import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLiveRefresh, type LiveTopics } from '../live/LiveProvider';
import type { RideError } from './ridesRepository';

export interface Page<T, C> {
  items: T[];
  nextCursor: C | null;
}

export type PagedResult<T, C, E> = { ok: true; data: Page<T, C> } | { ok: false; error: E };

export type PagedListState<T, C, E = RideError> =
  | { status: 'loading' }
  | { status: 'error'; error: E }
  | {
      status: 'ready';
      items: T[];
      nextCursor: C | null;
      loadingMore: boolean;
      /** A failed refresh or "load more"; the items already shown stay on screen. */
      notice: E | null;
    };

export interface PagedListLiveOptions<T> {
  /** What the list shows, so it reloads by itself when that changes (VROAM-25). */
  topics: LiveTopics;
  /** Identifies an item, so items loaded below the first page stay in place. */
  keyOf: (item: T) => string;
}

/**
 * A keyset-paginated list that reloads its first page whenever the screen gains focus, so it
 * reflects changes made elsewhere. Responses that arrive after a newer request are ignored.
 * With `live`, it also reloads the first page by itself while open: items already loaded
 * further down stay in place, and a failed live reload changes nothing.
 */
export function usePagedList<T, C, E = RideError>(
  load: (cursor: C | null) => Promise<PagedResult<T, C, E>>,
  live?: PagedListLiveOptions<T>,
) {
  const [state, setState] = useState<PagedListState<T, C, E>>({ status: 'loading' });
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const result = await load(null);
    if (current !== generation.current) return;
    setState((previous) => {
      if (result.ok) {
        return { status: 'ready', ...result.data, loadingMore: false, notice: null };
      }
      return previous.status === 'ready'
        ? { ...previous, loadingMore: false, notice: result.error }
        : { status: 'error', error: result.error };
    });
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const keyOf = live?.keyOf;
  const liveRefresh = useCallback(async () => {
    const current = ++generation.current;
    const result = await load(null);
    if (current !== generation.current || !result.ok) return;
    setState((previous) => {
      const page = result.data;
      if (previous.status !== 'ready' || !keyOf || previous.items.length <= page.items.length) {
        return { status: 'ready', ...page, loadingMore: false, notice: null };
      }
      const fresh = new Set(page.items.map(keyOf));
      const below = previous.items
        .slice(page.items.length)
        .filter((item) => !fresh.has(keyOf(item)));
      return { ...previous, items: [...page.items, ...below], loadingMore: false };
    });
  }, [load, keyOf]);

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  useLiveRefresh(live?.topics ?? {}, () => {
    if (!live) return;
    // "Load more" in progress: its result would be dropped, so leave it to finish.
    if (stateRef.current.status === 'ready' && stateRef.current.loadingMore) return;
    void liveRefresh();
  });

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    void refresh();
  }, [refresh]);

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || !state.nextCursor || state.loadingMore) return;
    const cursor = state.nextCursor;
    const current = ++generation.current;
    setState({ ...state, loadingMore: true, notice: null });
    const result = await load(cursor);
    if (current !== generation.current) return;
    setState((previous) => {
      if (previous.status !== 'ready') return previous;
      return result.ok
        ? {
            ...previous,
            items: [...previous.items, ...result.data.items],
            nextCursor: result.data.nextCursor,
            loadingMore: false,
          }
        : { ...previous, loadingMore: false, notice: result.error };
    });
  }, [load, state]);

  /** Applies a local change to the loaded items (e.g. marking one read). */
  const update = useCallback((change: (items: T[]) => T[]) => {
    setState((previous) =>
      previous.status === 'ready' ? { ...previous, items: change(previous.items) } : previous,
    );
  }, []);

  return { state, refresh, retry, loadMore, update };
}
