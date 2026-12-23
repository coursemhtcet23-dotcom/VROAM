import { act, renderHook, waitFor } from '@testing-library/react-native';

import { fakeLocationRepository, POPULAR, searchPlace } from '../../../../jest/locationFixtures';
import type { LocationResult } from '../locationRepository';
import type { PlaceSuggestion } from '../places';
import { SEARCH_DEBOUNCE_MS, useLocationSearch } from '../useLocationSearch';

type Deferred = { resolve: (r: LocationResult<PlaceSuggestion[]>) => void };

describe('useLocationSearch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const setup = async (repository = fakeLocationRepository()) => {
    const view = await renderHook(() => useLocationSearch(repository, { lat: 19, lng: 72.8 }));
    return { repository, ...view };
  };

  it('shows popular places first and filters them as the user types, without searching', async () => {
    const { result, repository } = await setup();
    await waitFor(() => expect(result.current.popular).toEqual(POPULAR));
    await act(async () => {
      result.current.setQuery('vj');
    });
    expect(result.current.popular.map((p) => p.name)).toEqual(['VJTI Campus']);
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2);
    });
    expect(repository.search).not.toHaveBeenCalled();
  });

  it('searches once after the typing pause, biased to the map area', async () => {
    const andheri = searchPlace('Andheri Station', 19.1197, 72.8464);
    const repository = fakeLocationRepository({
      search: jest.fn(async () => ({ ok: true as const, data: [andheri] })),
    });
    const { result } = await setup(repository);
    await act(async () => {
      result.current.setQuery('And');
    });
    await act(async () => {
      result.current.setQuery('Andh');
    });
    await act(async () => {
      result.current.setQuery('Andhe');
    });
    expect(result.current.searching).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    });
    expect(repository.search).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(repository.search).toHaveBeenCalledTimes(1);
    expect(repository.search).toHaveBeenCalledWith('Andhe', { lat: 19, lng: 72.8 });
    await waitFor(() => expect(result.current.results).toEqual([andheri]));
    expect(result.current.searching).toBe(false);
  });

  it('doesn’t ask the provider when the query names a popular place exactly', async () => {
    const { result, repository } = await setup();
    await waitFor(() => expect(result.current.popular).toHaveLength(2));
    await act(async () => {
      result.current.setQuery('vjti campus');
    });
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2);
    });
    expect(repository.search).not.toHaveBeenCalled();
    expect(result.current.searching).toBe(false);
  });

  it('ignores a slow response for an older query', async () => {
    const calls: Deferred[] = [];
    const repository = fakeLocationRepository({
      search: jest.fn(
        () =>
          new Promise<LocationResult<PlaceSuggestion[]>>((resolve) => {
            calls.push({ resolve });
          }),
      ),
    });
    const { result } = await setup(repository);
    await act(async () => {
      result.current.setQuery('Bandra');
    });
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    await act(async () => {
      result.current.setQuery('Borivali');
    });
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(calls).toHaveLength(2);
    const borivali = searchPlace('Borivali Station', 19.229, 72.857);
    await act(async () => calls[1]?.resolve({ ok: true, data: [borivali] }));
    await act(async () =>
      calls[0]?.resolve({ ok: true, data: [searchPlace('Bandra', 19.05, 72.84)] }),
    );
    expect(result.current.results).toEqual([borivali]);
  });

  it('reports no results and errors without inventing places', async () => {
    const repository = fakeLocationRepository();
    repository.search.mockResolvedValueOnce({ ok: true, data: [] }).mockResolvedValueOnce({
      ok: false,
      error: { kind: 'dailyLimit', message: 'Address search is paused for today.' },
    });
    const { result } = await setup(repository);
    await act(async () => {
      result.current.setQuery('Nowhere');
    });
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    await waitFor(() => expect(result.current.noResults).toBe(true));
    await act(async () => {
      result.current.setQuery('Nowhere2');
    });
    await act(async () => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    await waitFor(() => expect(result.current.error?.kind).toBe('dailyLimit'));
    expect(result.current.results).toEqual([]);
  });

  it('reports popular places failing to load, and retries', async () => {
    const repository = fakeLocationRepository();
    repository.listPopularPlaces.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'Offline.' },
    });
    const { result } = await setup(repository);
    await waitFor(() => expect(result.current.popularError?.kind).toBe('offline'));
    await act(async () => {
      result.current.retryPopular();
    });
    await waitFor(() => expect(result.current.popular).toEqual(POPULAR));
    expect(result.current.popularError).toBeNull();
  });
});
