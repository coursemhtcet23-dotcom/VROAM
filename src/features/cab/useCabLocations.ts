import { useCallback, useEffect, useState } from 'react';

import { useLocationRepository } from '../location/LocationProvider';
import type { CabLocations, LocationError } from '../location/locationRepository';

export type CabLocationsState =
  | { status: 'loading' }
  | { status: 'ready'; locations: CabLocations }
  /** The caller isn't the creator, or the ride is no longer open, locked or in progress. */
  | { status: 'unavailable' }
  | { status: 'error'; error: LocationError };

const NO_REPOSITORY: CabLocationsState = {
  status: 'error',
  error: { kind: 'unknown', message: 'Locations aren’t available right now.' },
};

/**
 * The places for the "Book a cab" sheet (get_ride_cab_locations, VROAM-22). The sheet mounts
 * the component using this each time it opens, so the places are read afresh every time (a
 * rider who left or was removed is gone), and again on retry. Kept in memory only.
 */
export function useCabLocations(rideId: string): {
  state: CabLocationsState;
  retry: () => void;
} {
  const repository = useLocationRepository();
  const [state, setState] = useState<CabLocationsState>(
    repository ? { status: 'loading' } : NO_REPOSITORY,
  );
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!repository) return undefined;
    let live = true;
    void repository.getCabLocations(rideId).then((response) => {
      if (!live) return;
      if (!response.ok) setState({ status: 'error', error: response.error });
      else if (response.data === null) setState({ status: 'unavailable' });
      else setState({ status: 'ready', locations: response.data });
    });
    return () => {
      live = false;
    };
  }, [repository, rideId, tick]);

  return { state, retry };
}
