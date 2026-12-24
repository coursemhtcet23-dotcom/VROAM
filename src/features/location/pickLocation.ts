import { useNavigation } from '@react-navigation/native';
import { useCallback, useEffect, useRef } from 'react';

import type { GeoPoint, PickedLocation } from './places';

/**
 * Hands the picker's result back to the screen that opened it. Navigation params must stay
 * serialisable, so the opener keeps its callback here under a one-off id and the picker
 * resolves it (null when the user leaves without confirming).
 */
type Resolver = (picked: PickedLocation | null) => void;
const pending = new Map<string, Resolver>();
let counter = 0;

export function registerPicker(resolve: Resolver): string {
  counter += 1;
  const id = `pick-${counter}`;
  pending.set(id, resolve);
  return id;
}

/** Delivers the result once; later calls for the same id do nothing. */
export function resolvePicker(id: string, picked: PickedLocation | null): void {
  const resolve = pending.get(id);
  pending.delete(id);
  resolve?.(picked);
}

export interface PickOptions {
  /** Shown in the picker's app bar, e.g. "From". */
  title: string;
  initial?: PickedLocation | null;
  /** Where to centre the map and bias the search when nothing is chosen yet. */
  near?: GeoPoint | null;
  /** Who will see this pin (VROAM-18), shown in the picker. Seat requests only. */
  sharingNotice?: string;
  /** The other place of the pair, for the "almost the same spot" warning (VROAM-23). */
  other?: { label: string; point: GeoPoint } | null;
}

/** Opens the full-screen location picker and calls `onPicked` with the confirmed place. */
export function usePickLocation(onPicked: (picked: PickedLocation) => void) {
  const navigation = useNavigation();
  const callback = useRef(onPicked);
  useEffect(() => {
    callback.current = onPicked;
  });
  return useCallback(
    ({ title, initial = null, near = null, sharingNotice, other = null }: PickOptions) => {
      const requestId = registerPicker((picked) => {
        if (picked) callback.current(picked);
      });
      navigation.navigate('LocationPicker', {
        requestId,
        title,
        initial,
        near,
        ...(sharingNotice ? { sharingNotice } : {}),
        ...(other ? { other } : {}),
      });
    },
    [navigation],
  );
}
