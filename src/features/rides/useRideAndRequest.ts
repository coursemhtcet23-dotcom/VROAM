import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import type { MyJoinRequest } from './joinRequests';
import type { MyRideMembership } from './rideLifecycle';
import type { RideDetail, RideResult } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';

export type RideAndRequestState =
  | { status: 'loading' }
  | {
      status: 'ready';
      ride: RideResult<RideDetail>;
      /** The signed-in user's latest request on this ride, or null if they never requested. */
      request: RideResult<MyJoinRequest | null>;
      /** Their own latest seat (active, left or removed), or null if they never had one. */
      membership: RideResult<MyRideMembership | null>;
    };

/**
 * A ride with the signed-in user's request and seat on it, read from the database together
 * and again whenever the screen regains focus, so a screen always shows the persisted state
 * (for example after a withdrawal, a creator's decision, a removal or a cancellation), never
 * an optimistic guess.
 */
export function useRideAndRequest(rideId: string) {
  const repository = useRidesRepository();
  const [state, setState] = useState<RideAndRequestState>({ status: 'loading' });
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    const [ride, request, membership] = await Promise.all([
      repository.getRide(rideId),
      repository.getMyJoinRequest(rideId),
      repository.getMyRideMembership(rideId),
    ]);
    if (current !== generation.current) return;
    setState({ status: 'ready', ride, request, membership });
  }, [repository, rideId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    void load();
  }, [load]);

  return { state, reload, refresh: load };
}
