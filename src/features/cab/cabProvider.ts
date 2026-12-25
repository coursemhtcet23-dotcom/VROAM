import { Linking } from 'react-native';

import type { CabPlace } from '../location/locationRepository';
import type { GeoPoint } from '../location/places';

/** A place with an exact pin. Only these go into a link with stops (decision log #27). */
export interface PinnedCabPlace {
  name: string;
  point: GeoPoint;
}

/**
 * The most stops after the pickup in one link: Uber showed a pickup and 7 stops in order on
 * the phone check. That is enough for the largest ride (the start, 3 riders' pickups and
 * drop-offs, and the end). Uber may still limit stops when booking.
 */
export const MAX_CAB_STOPS = 7;

/**
 * A cab app the ride's creator can open with one pickup and one drop-off, or with a pickup and
 * stops in the creator's order (VROAM-22). VROAM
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
  /**
   * The link with one pickup and then 1 to MAX_CAB_STOPS stops in the given order; the last
   * stop is the final drop-off. Exact pins only, with their place names; nothing else.
   */
  linkWithStops(pickup: PinnedCabPlace, stops: readonly PinnedCabPlace[]): string;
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

/** One place in Uber's JSON form: the exact point and the place name, nothing else. */
const uberStop = (place: PinnedCabPlace) =>
  JSON.stringify({
    latitude: Number(coordinate(place.point.lat)),
    longitude: Number(coordinate(place.point.lng)),
    addressLine1: place.name.trim(),
  });

function uberLink(places: [string, string][]): string {
  const clientId = uberClientId();
  const params: [string, string][] = [
    ['action', 'setPickup'],
    ...(clientId ? ([['client_id', clientId]] as [string, string][]) : []),
    ...places,
  ];
  const query = params
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `uber://?${query}`;
}

/**
 * Uber's documented app link (`uber://?action=setPickup`), checked on an Android phone with
 * two pins, one pin, names only and names with symbols and non-English letters.
 */
export const uber: CabProvider = {
  id: 'uber',
  name: 'Uber',
  link(pickup, dropoff) {
    return uberLink([...uberPlace('pickup', pickup), ...uberPlace('dropoff', dropoff)]);
  },
  /**
   * Stops use `pickup=<JSON>&drop[0]=<JSON>&drop[1]=…`, the form Uber documents for its web
   * link. Uber doesn't document it for the app link: it was checked on one Android phone
   * (a pickup and up to 7 stops, shown in order) and could stop working without notice, so
   * the one pickup, one drop-off link stays available.
   */
  linkWithStops(pickup, stops) {
    if (stops.length < 1 || stops.length > MAX_CAB_STOPS) {
      throw new RangeError(`A link with stops needs 1 to ${MAX_CAB_STOPS} stops.`);
    }
    return uberLink([
      ['pickup', uberStop(pickup)],
      ...stops.map((stop, index): [string, string] => [`drop[${index}]`, uberStop(stop)]),
    ]);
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
  return openLink(provider.link(pickup, dropoff));
}

/** Opens the cab app with a pickup and stops in order, as openCabApp. */
export async function openCabAppWithStops(
  provider: CabProvider,
  pickup: PinnedCabPlace,
  stops: readonly PinnedCabPlace[],
): Promise<CabOpenResult> {
  return openLink(provider.linkWithStops(pickup, stops));
}

/** The link is built before this, so a wrong stop count is thrown, not shown as "unavailable". */
async function openLink(link: string): Promise<CabOpenResult> {
  try {
    await Linking.openURL(link);
    return 'opened';
  } catch {
    return 'unavailable';
  }
}
