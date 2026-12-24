import * as Clipboard from 'expo-clipboard';

import type { GeoPoint } from '../location/places';

/**
 * The text copied for an exact location: "lat, lng" with six decimals, e.g.
 * "19.018139, 72.844519". Uber's pickup, drop-off and stop fields accept this when pasted
 * (checked on an Android phone). Nothing else goes in the copied text.
 */
export function formatCoordinates(point: GeoPoint): string {
  return `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
}

/**
 * Copies one location when the creator taps the button: the only time VROAM puts another
 * person's coordinates anywhere on the device (decision log #25). Exact locations are marked
 * sensitive so Android hides them in its clipboard preview. Returns false when copying failed.
 */
export async function copyLocation(text: string, exact: boolean): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(
      text,
      exact ? { android: { isSensitive: true } } : undefined,
    );
  } catch {
    return false;
  }
}
