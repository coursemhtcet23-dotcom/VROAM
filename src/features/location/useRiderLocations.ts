import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useLocationRepository } from './LocationProvider';
import type { LocationError, RiderLocation } from './locationRepository';

/** How often a visible ride's riders are re-read while their pins can change. */
export const RIDER_REFRESH_MS = 60_000;

export type RiderLocationsState =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'ready'; riders: RiderLocation[] }
  | { status: 'error'; error: LocationError };

export interface RiderLocationsOptions {
  /** Load at all: the screen is focused and the viewer is on the ride (or asked to join). */
  active: boolean;
  /** Re-read every RIDER_REFRESH_MS while active (the ride is open, locked or in progress). */
  poll: boolean;
}

/**
 * The riders and requesters on one ride the database lets the caller see, with only the
 * coordinates it shares (list_ride_rider_locations, VROAM-18). Re-read when `refreshKey`
 * changes (ride status, seats, the viewer's seat), when the screen regains focus or the app
 * returns to the foreground, and periodically while `poll`. Kept in memory only: a new key
 * or a failed read drops the previous riders, so pins the viewer may no longer see vanish.
 */
export function useRiderLocations(
  rideId: string | null,
  refreshKey: string,
  { active, poll }: RiderLocationsOptions,
): { state: RiderLocationsState; retry: () => void } {
  const repository = useLocationRepository();
  const [result, setResult] = useState<{ key: string; state: RiderLocationsState } | null>(null);
  const [tick, setTick] = useState(0);
  const key = `${rideId ?? ''}|${refreshKey}`;
  const enabled = active && repository !== null && rideId !== null;
  const retry = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return undefined;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') retry();
    });
    const timer = poll ? setInterval(retry, RIDER_REFRESH_MS) : null;
    return () => {
      subscription.remove();
      if (timer) clearInterval(timer);
    };
  }, [enabled, poll, retry]);

  useEffect(() => {
    if (!enabled || !repository || !rideId) return undefined;
    let live = true;
    void repository.listRiderLocations(rideId).then((response) => {
      if (!live) return;
      setResult({
        key,
        state: response.ok
          ? { status: 'ready', riders: response.data }
          : { status: 'error', error: response.error },
      });
    });
    return () => {
      live = false;
    };
  }, [enabled, repository, rideId, key, tick]);

  if (!repository || !rideId) return { state: { status: 'off' }, retry };
  if (result && result.key === key) return { state: result.state, retry };
  return { state: enabled ? { status: 'loading' } : { status: 'off' }, retry };
}
