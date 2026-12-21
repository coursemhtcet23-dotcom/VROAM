import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import type { LobbyMember } from './rideLifecycle';
import type { RideDetail, RideResult } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';

export type RideLobbyState =
  | { status: 'loading' }
  | { status: 'ready'; ride: RideResult<RideDetail>; members: RideResult<LobbyMember[]> };

/**
 * A ride and its active members for the creator (lobby and creator confirmations), re-read
 * whenever the screen regains focus so seats, members and status are always as committed.
 */
export function useRideLobby(rideId: string) {
  const repository = useRidesRepository();
  const [state, setState] = useState<RideLobbyState>({ status: 'loading' });
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    const [ride, members] = await Promise.all([
      repository.getRide(rideId),
      repository.listRideMembers(rideId),
    ]);
    if (current !== generation.current) return;
    setState({ status: 'ready', ride, members });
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
