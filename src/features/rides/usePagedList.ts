import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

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

/**
 * A keyset-paginated list that reloads its first page whenever the screen gains focus, so it
 * reflects changes made elsewhere. Responses that arrive after a newer request are ignored.
 */
export function usePagedList<T, C, E = RideError>(
  load: (cursor: C | null) => Promise<PagedResult<T, C, E>>,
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
