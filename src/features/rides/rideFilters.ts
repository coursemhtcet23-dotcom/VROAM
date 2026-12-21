import { addLocalDays, startOfLocalDay } from './departureTime';
import { ROUTE_LABEL_MAX, type RideType } from './rideDraft';
import { rideTypeLabel } from './rideSummary';

/**
 * Feed filters (Figma 2:30 search + filter control, 14:17 "Your search"). They only narrow
 * what list_community_rides already allows the caller to see; they are never authorization.
 */
export type DayFilter = 'any' | 'today' | 'tomorrow';

export interface RideFilters {
  /** Matched against origin and destination labels. */
  search: string;
  day: DayFilter;
  rideType: RideType | null;
  /** Seats the viewer needs (1-3; the creator always holds one of the 4). */
  minSeats: number | null;
}

export const noFilters: RideFilters = { search: '', day: 'any', rideType: null, minSeats: null };

/** Bounded like route labels so a pasted paragraph isn't sent to the server. */
export const SEARCH_MAX = ROUTE_LABEL_MAX;
export const SEAT_FILTER_OPTIONS = [1, 2, 3] as const;

export function normalizedSearch(search: string): string {
  return search.trim().slice(0, SEARCH_MAX);
}

export function hasActiveFilters(filters: RideFilters): boolean {
  return (
    normalizedSearch(filters.search) !== '' ||
    filters.day !== 'any' ||
    filters.rideType !== null ||
    filters.minSeats !== null
  );
}

/** Local-day departure window for the day filter, or null for any day. */
export function dayWindow(day: DayFilter, now: Date): { from: Date; before: Date } | null {
  if (day === 'any') return null;
  const offset = day === 'today' ? 0 : 1;
  const from = addLocalDays(startOfLocalDay(now), offset);
  return { from, before: addLocalDays(from, 1) };
}

const dayLabels: Record<DayFilter, string> = {
  any: 'Any day',
  today: 'Today',
  tomorrow: 'Tomorrow',
};

export const dayFilterLabel = (day: DayFilter) => dayLabels[day];

export const seatFilterLabel = (seats: number) => `${seats}+ ${seats === 1 ? 'seat' : 'seats'}`;

/** Rows for the no-results "Your search" card (14:17). */
export function searchSummaryRows(filters: RideFilters): { label: string; value: string }[] {
  const search = normalizedSearch(filters.search);
  return [
    { label: 'Route', value: search ? `Contains “${search}”` : 'Any route' },
    { label: 'Departure', value: dayFilterLabel(filters.day) },
    ...(filters.rideType ? [{ label: 'Ride type', value: rideTypeLabel(filters.rideType) }] : []),
    ...(filters.minSeats ? [{ label: 'Seats', value: seatFilterLabel(filters.minSeats) }] : []),
  ];
}
