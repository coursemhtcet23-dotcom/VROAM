import { useEffect, useState } from 'react';

import { useLocationRepository } from './LocationProvider';
import type { RideLocations } from './locationRepository';

/**
 * The exact pins the database lets the caller see for one ride (get_ride_locations): the
 * ride's start and end for its creator and accepted riders, plus the caller's own pickup
 * and drop-off. Null until loaded, when there's no location repository, or on failure: the
 * map is optional, so the screen simply shows the text route.
 */
export function useRideLocations(rideId: string | null, refreshKey: string): RideLocations | null {
  const repository = useLocationRepository();
  const [state, setState] = useState<{ key: string; data: RideLocations } | null>(null);
  const key = `${rideId ?? ''}|${refreshKey}`;

  useEffect(() => {
    if (!repository || !rideId) return;
    let active = true;
    void repository.getRideLocations(rideId).then((result) => {
      if (active && result.ok) setState({ key, data: result.data });
    });
    return () => {
      active = false;
    };
  }, [repository, rideId, key]);

  return state && state.key === key ? state.data : null;
}
