import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import type { RideResult } from './ridesRepository';
import { useRidesRepository } from './RidesProvider';
import type { MyPayment, PaymentQr, Settlement } from './settlement';

export type LoadState<T> = { status: 'loading' } | { status: 'ready'; result: RideResult<T> };

/** Loads on focus (so a screen shows changes made elsewhere) and ignores stale responses. */
function useFocusedResult<T>(load: () => Promise<RideResult<T>>) {
  const [state, setState] = useState<LoadState<T>>({ status: 'loading' });
  const generation = useRef(0);

  const run = useCallback(async () => {
    const current = ++generation.current;
    const result = await load();
    if (current !== generation.current) return;
    setState({ status: 'ready', result });
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      void run();
    }, [run]),
  );

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    void run();
  }, [run]);

  return { state, reload };
}

/** The signed-in rider's share and payment; null when they have no share to pay. */
export function useMyPayment(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getMyPayment(rideId), [repository, rideId]);
  return useFocusedResult<MyPayment | null>(load);
}

/** The creator's settlement dashboard, with totals computed by the database. */
export function useSettlement(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getSettlement(rideId), [repository, rideId]);
  return useFocusedResult<Settlement>(load);
}

/** The creator's payment QR rows: their own UPI ID and each unpaid rider's amount. */
export function usePaymentQr(rideId: string) {
  const repository = useRidesRepository();
  const load = useCallback(() => repository.getPaymentQr(rideId), [repository, rideId]);
  return useFocusedResult<PaymentQr[]>(load);
}
