import { useCallback, useEffect, useRef, useState } from 'react';

import type { LocationError, LocationRepository } from './locationRepository';
import {
  isExactPopularMatch,
  matchPopular,
  SEARCH_MIN_CHARS,
  type GeoPoint,
  type PlaceSuggestion,
} from './places';

/** Pause after the last keystroke before asking the address provider. */
export const SEARCH_DEBOUNCE_MS = 450;

export interface LocationSearchState {
  query: string;
  setQuery: (text: string) => void;
  /** Matching popular places (all of them for an empty query). */
  popular: PlaceSuggestion[];
  /** Address matches for the latest query; empty until one arrives. */
  results: PlaceSuggestion[];
  searching: boolean;
  /** The last search failed; the user can still place the pin by hand. */
  error: LocationError | null;
  /** The latest search finished with no matches. */
  noResults: boolean;
  popularError: LocationError | null;
  retryPopular: () => void;
  /** Asks again for the latest query (after a failed search). */
  retrySearch: () => void;
}

/**
 * Picker search: popular places first (no provider call), then address matches for queries of
 * at least three characters after a typing pause. Results from an older query are ignored.
 */
export function useLocationSearch(
  repository: LocationRepository,
  near: GeoPoint | null,
): LocationSearchState {
  const [query, setQueryState] = useState('');
  const [places, setPlaces] = useState<PlaceSuggestion[]>([]);
  const [popularError, setPopularError] = useState<LocationError | null>(null);
  const [popularAttempt, setPopularAttempt] = useState(0);
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<LocationError | null>(null);
  const [noResults, setNoResults] = useState(false);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const latest = useRef(0);
  const nearRef = useRef(near);
  useEffect(() => {
    nearRef.current = near;
  });

  useEffect(() => {
    let active = true;
    void repository.listPopularPlaces().then((result) => {
      if (!active) return;
      if (result.ok) {
        setPlaces(result.data);
        setPopularError(null);
      } else {
        setPopularError(result.error);
      }
    });
    return () => {
      active = false;
    };
  }, [repository, popularAttempt]);

  const trimmed = query.trim();
  const shouldSearch = trimmed.length >= SEARCH_MIN_CHARS && !isExactPopularMatch(places, trimmed);

  useEffect(() => {
    const id = ++latest.current;
    if (!shouldSearch) return;
    const timer = setTimeout(() => {
      void repository.search(trimmed, nearRef.current).then((result) => {
        if (id !== latest.current) return;
        setSearching(false);
        if (result.ok) {
          setResults(result.data);
          setNoResults(result.data.length === 0);
          setError(null);
        } else {
          setResults([]);
          setNoResults(false);
          setError(result.error);
        }
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [repository, trimmed, shouldSearch, searchAttempt]);

  const setQuery = useCallback((text: string) => {
    setQueryState(text);
    setResults([]);
    setNoResults(false);
    setError(null);
    const next = text.trim();
    setSearching(next.length >= SEARCH_MIN_CHARS);
  }, []);

  return {
    query,
    setQuery,
    popular: matchPopular(places, query),
    results,
    searching: searching && shouldSearch,
    error,
    noResults,
    popularError,
    retryPopular: () => setPopularAttempt((n) => n + 1),
    retrySearch: () => {
      setError(null);
      setSearching(shouldSearch);
      setSearchAttempt((n) => n + 1);
    },
  };
}
