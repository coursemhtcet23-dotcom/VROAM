import { Linking } from 'react-native';

import type { CabPlace } from '../location/locationRepository';

/**
 * A cab app the ride's creator can open with one pickup and one drop-off (VROAM-22). VROAM
 * only opens the app: it doesn't book or pay, and never learns whether a cab was booked.
 * Only Uber is offered for now (decision log #25); another app needs its own link checked on
 * a phone before it is added here.
 */
export interface CabProvider {
  id: 'uber';
  /** Plain text name shown in the app (no logos, no partnership claim). */
  name: string;
  /**
   * The link that opens the app. It carries only the two places: exact points where the
   * creator may share them, otherwise just the place names for the cab app to look up.
   * Never names, phone numbers, UPI IDs, notes or ride ids.
   */
  link(pickup: CabPlace, dropoff: CabPlace): string;
}

/** Six decimals (about 0.1 m), as in the copied text. */
const coordinate = (value: number) => value.toFixed(6);

/** Uber's optional client id is public; only letters, digits, '-' and '_' are accepted. */
function uberClientId(): string | null {
  const value = process.env.EXPO_PUBLIC_UBER_CLIENT_ID?.trim();
  return value && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}

function uberPlace(role: 'pickup' | 'dropoff', place: CabPlace): [string, string][] {
  const name = place.name.trim();
  if (place.point) {
    return [
      [`${role}[latitude]`, coordinate(place.point.lat)],
      [`${role}[longitude]`, coordinate(place.point.lng)],
      [`${role}[nickname]`, name],
    ];
  }
  // No exact pin: Uber looks the name up itself, and the creator is asked to check it.
  return [
    [`${role}[nickname]`, name],
    [`${role}[formatted_address]`, name],
  ];
}

/**
 * Uber's documented app link (`uber://?action=setPickup`), checked on an Android phone with
 * two pins, one pin, names only and names with symbols and non-English letters.
 */
export const uber: CabProvider = {
  id: 'uber',
  name: 'Uber',
  link(pickup, dropoff) {
    const clientId = uberClientId();
    const params: [string, string][] = [
      ['action', 'setPickup'],
      ...(clientId ? ([['client_id', clientId]] as [string, string][]) : []),
      ...uberPlace('pickup', pickup),
      ...uberPlace('dropoff', dropoff),
    ];
    const query = params
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join('&');
    return `uber://?${query}`;
  },
};

export type CabOpenResult = 'opened' | 'unavailable';

/**
 * Opens the cab app. `openURL` rejects when the app isn't installed or can't be opened; that
 * is returned as 'unavailable' for the sheet to explain, and the creator stays in VROAM.
 * 'opened' only means the app was launched, never that a cab was booked. The link carries
 * exact points, so it is never logged.
 */
export async function openCabApp(
  provider: CabProvider,
  pickup: CabPlace,
  dropoff: CabPlace,
): Promise<CabOpenResult> {
  try {
    await Linking.openURL(provider.link(pickup, dropoff));
    return 'opened';
  } catch {
    return 'unavailable';
  }
}
