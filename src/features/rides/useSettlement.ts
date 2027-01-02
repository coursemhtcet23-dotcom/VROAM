import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import { useLiveRefresh } from '../live/LiveProvider';
import { isPassingFailure } from './liveReload';
import type { MeterRideState } from './meter';
import type { RideDetail, RideResult } from './ridesRepository';
import { isFareEntered } from './fares';
import { useRidesRepository } from './RidesProvider';
import type { MyPayment, PaymentQr, Settlement } from './settlement';

export type LoadState<T> = { status: 'loading' } | { status: 'ready'; result: RideResult<T> };

/**
 * Loads on focus (so a screen shows changes made elsewhere), reloads by itself when the ride
 * changes while the screen is open (VROAM-25, keeping what is shown if that reload fails) and
 * ignores stale responses.
 */
function useFocusedResult<T>(rideId: string, load: () => Promise<RideResult<T>>) {
  const [state, setState] = useState<LoadState<T>>({ status: 'loading' });
  const generation = useRef(0);

  const run = useCallback(
    async (live = false) => {
      const current = ++generation.current;
      const result = await load();
      if (current !== generation.current) return;
      setState((previous) =>
        live && isPassingFailure(result) && previous.status === 'ready'
          ? previous
          : { status: 'ready', result },
      );
    },
    [load],
  );

  useFocusEffect(
    useCallback(() => {
      void run();
    }, [run]),
  );

  useLiveRefresh({ rideId }, () => void run(true));

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    void run();
  }, [run]);

  /** Loads again while keeping what is on screen, so nothing being typed is lost. */
  const refresh = useCallback(() => run(), [run]);

  return { state, reload, refresh };
}

/** The signed-in rider's share and payment; null when they have no share to pay. */
export function useMyPayment(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getMyPayment(rideId), [repository, rideId]);
  return useFocusedResult<MyPayment | null>(rideId, load);
}

/** The creator's settlement dashboard, with totals computed by the database. */
export function useSettlement(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getSettlement(rideId), [repository, rideId]);
  return useFocusedResult<Settlement>(rideId, load);
}

/**
 * Payment QR rows for the person owed: their own UPI ID and each open amount. `meter` reads
 * the amounts of an auto paid for as people get off.
 */
export function usePaymentQr(rideId: string, meter: boolean) {
  const repository = useRidesRepository();
  const load = useCallback(
    () => (meter ? repository.getMeterQr(rideId) : repository.getPaymentQr(rideId)),
    [repository, rideId, meter],
  );
  return useFocusedResult<PaymentQr[]>(rideId, load);
}

/** How a started ride is paid for and, on a metered auto, everything its screen shows. */
export function useMeterRide(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getMeterRide(rideId), [repository, rideId]);
  return useFocusedResult<MeterRideState>(rideId, load);
}

/**
 * How a ride is paid for, once it has started and for people on it; otherwise null and
 * nothing is asked.
 */
export function useFareFlow(
  rideId: string,
  ride: Pick<RideDetail, 'status' | 'viewerRole'> | null,
) {
  const repository = useRidesRepository();
  const applies =
    ride !== null &&
    ride.viewerRole !== 'community' &&
    (ride.status === 'in_progress' || isFareEntered(ride.status));
  const load = useCallback(
    async (): Promise<RideResult<MeterRideState | null>> =>
      applies ? repository.getMeterRide(rideId) : { ok: true, data: null },
    [repository, rideId, applies],
  );
  const { state, reload } = useFocusedResult<MeterRideState | null>(rideId, load);
  return {
    flow: applies && state.status === 'ready' && state.result.ok ? state.result.data : null,
    error: applies && state.status === 'ready' && !state.result.ok ? state.result.error : null,
    reload,
  };
}
