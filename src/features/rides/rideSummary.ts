import type { RideType, SplitMethod } from './rideDraft';

const rideTypeLabels: Record<RideType, string> = { cab: 'Cab', auto: 'Auto', bike: 'Bike' };
const splitLabels: Record<SplitMethod, string> = {
  equal: 'Equal split',
  distance: 'Distance-based',
};

export const rideTypeLabel = (type: RideType) => rideTypeLabels[type];

export function routeLine(origin: string, destination: string): string {
  return `${origin.trim()} → ${destination.trim()}`;
}

/** "Equal split · Cab" (Figma 14:21 "Fare split" row). */
export function fareSplitLine(split: SplitMethod, type: RideType): string {
  return `${splitLabels[split]} · ${rideTypeLabels[type]}`;
}

/** "1 of 4 filled · 3 left". Filled counts accepted members, the creator included. */
export function seatsLine(total: number, filled: number): string {
  return `${filled} of ${total} filled · ${Math.max(0, total - filled)} left`;
}

/** "4 total · 1 filled · 3 left" (review, before any member besides the creator exists). */
export function capacityLine(total: number, filled = 1): string {
  return `${total} total · ${filled} filled · ${Math.max(0, total - filled)} left`;
}

/** "NMIMS", "NMIMS and Western Line", "NMIMS, NMIMS MBA 2026, and Western Line". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

export function audienceTitle(count: number): string {
  return `Visible to ${count} ${count === 1 ? 'community' : 'communities'}`;
}

/** Short public reference shown after posting, e.g. "Ride #R3F2A9C". */
export function rideReference(rideId: string): string {
  return `Ride #R${rideId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}
