import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import { useLiveRefresh } from '../live/LiveProvider';
import type { FareSplit } from './fares';
import { isPassingFailure } from './liveReload';
import type { RideDetail, RideResult } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';

export type RideFareState =
  | { status: 'loading' }
  | { status: 'ready'; ride: RideResult<RideDetail>; split: RideResult<FareSplit | null> };

/**
 * A ride and its fare split, re-read whenever the screen regains focus. With `previewPaise`
 * it loads the database's preview of that fare (creator review, nothing stored yet);
 * otherwise the committed split, which is null until the creator has entered the fare.
 * While the screen is open it also reloads by itself when the ride changes (VROAM-25),
 * keeping what is shown if that reload fails.
 */
export function useRideFare(rideId: string, previewPaise: number | null) {
  const repository = useRidesRepository();
  const [state, setState] = useState<RideFareState>({ status: 'loading' });
  const generation = useRef(0);

  const load = useCallback(
    async (live = false) => {
      const current = ++generation.current;
      const [ride, split] = await Promise.all([
        repository.getRide(rideId),
        previewPaise === null
          ? repository.getRideFare(rideId)
          : repository.previewRideFare(rideId, previewPaise),
      ]);
      if (current !== generation.current) return;
      const failed = isPassingFailure(ride) || isPassingFailure(split);
      setState((previous) =>
        live && failed && previous.status === 'ready' ? previous : { status: 'ready', ride, split },
      );
    },
    [repository, rideId, previewPaise],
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

  return { state, reload };
}
