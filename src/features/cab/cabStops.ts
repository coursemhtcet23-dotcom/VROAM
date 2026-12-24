import type { CabLocations, CabPlace } from '../location/locationRepository';

import { MAX_CAB_STOPS, type PinnedCabPlace } from './cabProvider';

/** One place for the cab app's list: the pickup, a stop or the final drop-off. */
export interface CabStop {
  key: string;
  /** e.g. "Ride start" or "Alice Iyer’s pickup", for labels and screen readers. */
  who: string;
  place: PinnedCabPlace;
}

/** A place that can't go into the link because it has no exact pin the creator may share. */
export interface UnpinnedCabPlace {
  key: string;
  who: string;
  name: string;
}

/** The pickup plus MAX_CAB_STOPS stops. */
export const MAX_CAB_PLACES = MAX_CAB_STOPS + 1;

/**
 * The starting list for "Open in Uber with stops" (decision log #27): the ride's start, then
 * accepted riders' pickups in the order they joined, then their drop-offs in the same order,
 * then the ride's end. This is not a route: VROAM never suggests or optimises an order, and
 * the creator arranges the list before opening the cab app. Places without an exact pin are
 * kept out of the link and returned separately, so the creator can add them by hand.
 */
export function defaultCabStops(locations: CabLocations): {
  stops: CabStop[];
  unpinned: UnpinnedCabPlace[];
} {
  const all: { key: string; who: string; place: CabPlace }[] = [
    { key: 'ride:start', who: 'Ride start', place: locations.start },
    ...locations.riders.map((rider) => ({
      key: `${rider.entryId}:pickup`,
      who: `${rider.name}’s pickup`,
      place: rider.pickup,
    })),
    ...locations.riders.map((rider) => ({
      key: `${rider.entryId}:dropoff`,
      who: `${rider.name}’s drop-off`,
      place: rider.dropoff,
    })),
    { key: 'ride:end', who: 'Ride end', place: locations.end },
  ];
  const stops: CabStop[] = [];
  const unpinned: UnpinnedCabPlace[] = [];
  for (const { key, who, place } of all) {
    if (place.point) stops.push({ key, who, place: { name: place.name, point: place.point } });
    else unpinned.push({ key, who, name: place.name });
  }
  return { stops, unpinned };
}

/** The list with one item moved from one position to another; out-of-range moves change nothing. */
export function moveCabStop<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(from, 1) as [T];
  next.splice(to, 0, item);
  return next;
}

/** What a place is in the cab app, by its position in the list. */
export function cabStopRole(index: number, count: number): string {
  if (index === 0) return 'Pickup';
  if (index === count - 1) return 'Final drop-off';
  return `Stop ${index}`;
}
