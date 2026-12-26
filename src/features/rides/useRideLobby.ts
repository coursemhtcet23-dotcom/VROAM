import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import { useLiveRefresh } from '../live/LiveProvider';
import { isPassingFailure } from './liveReload';
import type { LobbyMember } from './rideLifecycle';
import type { RideDetail, RideResult } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';

export type RideLobbyState =
  | { status: 'loading' }
  | { status: 'ready'; ride: RideResult<RideDetail>; members: RideResult<LobbyMember[]> };

/**
 * A ride and its active members for the creator (lobby and creator confirmations), re-read
 * whenever the screen regains focus so seats, members and status are always as committed,
 * and by itself when the ride changes while the screen is open (VROAM-25), keeping what is
 * shown if that reload fails.
 */
export function useRideLobby(rideId: string) {
  const repository = useRidesRepository();
  const [state, setState] = useState<RideLobbyState>({ status: 'loading' });
  const generation = useRef(0);

  const load = useCallback(
    async (live = false) => {
      const current = ++generation.current;
      const [ride, members] = await Promise.all([
        repository.getRide(rideId),
        repository.listRideMembers(rideId),
      ]);
      if (current !== generation.current) return;
      const failed = isPassingFailure(ride) || isPassingFailure(members);
      setState((previous) =>
        live && failed && previous.status === 'ready'
          ? previous
          : { status: 'ready', ride, members },
      );
    },
    [repository, rideId],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useLiveRefresh({ rideId }, () => void load(true));

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    void load();
  }, [load]);
  const refresh = useCallback(() => load(), [load]);

  return { state, reload, refresh };
}
