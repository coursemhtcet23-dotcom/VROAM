import type { MapPin } from '../../components/LocationsMap';
import type { RideLocations, RiderLocation } from './locationRepository';

/**
 * Shown in the seat-request form and picker when setting a pickup (VROAM-18; the cab
 * sentence since VROAM-22). Requests sent with it record share_notice_shown and
 * cab_notice_shown. Changing what it promises needs a new flag, not a new wording.
 */
export const PICKUP_SHARING_NOTICE =
  'The ride creator can see this, and may copy it or open it in a cab app to book the ride. Other riders can see your pickup once you’re accepted.';
/** Shown in the seat-request form and picker when setting a drop-off (as above). */
export const DROPOFF_SHARING_NOTICE =
  'The ride creator can see this exact spot, and may copy it or open it in a cab app to book the ride. Other accepted riders see only the place name.';

/** One person in the list under the ride map. */
export interface RiderPinRow {
  key: string;
  /** "1", "2"… for other people, "You" for the viewer. Matches the marker text. */
  badge: string;
  name: string;
  status: RiderLocation['status'];
  isMe: boolean;
  pickup: string;
  dropoff: string;
  pickupOnMap: boolean;
  dropoffOnMap: boolean;
}

export interface RidePinModel {
  pins: MapPin[];
  rows: RiderPinRow[];
}

interface Labels {
  origin: string;
  destination: string;
}

/**
 * The ride map's pins and the list under it. Uses only coordinates the database returned:
 * the ride's start and end and the viewer's own pins (get_ride_locations), and the riders it
 * shares (list_ride_rider_locations). A person without a shareable pin is listed by place
 * name only; nothing is ever placed from a name.
 *
 * `riders` is null while they're loading or unavailable: then only the viewer's own pins
 * are drawn, from `locations`, labelled with `own` (their request or seat).
 */
export function ridePinModel(
  ride: Labels,
  locations: RideLocations | null,
  riders: readonly RiderLocation[] | null,
  own: Labels | null,
): RidePinModel {
  const pins: MapPin[] = [];
  if (locations?.start) pins.push({ kind: 'start', label: ride.origin, point: locations.start });
  if (locations?.end) pins.push({ kind: 'end', label: ride.destination, point: locations.end });

  const rows: RiderPinRow[] = [];
  let number = 0;
  for (const rider of riders ?? []) {
    const badge = rider.isMe ? 'You' : String((number += 1));
    const who = rider.isMe ? 'Your' : `${rider.name}’s`;
    if (rider.pickupPoint) {
      pins.push({
        key: `pickup:${rider.entryId}`,
        kind: 'pickup',
        label: rider.pickup,
        point: rider.pickupPoint,
        badge,
        title: `${who} pickup`,
      });
    }
    if (rider.dropoffPoint) {
      pins.push({
        key: `dropoff:${rider.entryId}`,
        kind: 'dropoff',
        label: rider.dropoff,
        point: rider.dropoffPoint,
        badge,
        title: `${who} drop-off`,
      });
    }
    rows.push({
      key: rider.entryId,
      badge,
      name: rider.name,
      status: rider.status,
      isMe: rider.isMe,
      pickup: rider.pickup,
      dropoff: rider.dropoff,
      pickupOnMap: rider.pickupPoint !== null,
      dropoffOnMap: rider.dropoffPoint !== null,
    });
  }

  // The viewer's own pins when the riders list doesn't include them (not loaded yet, or
  // they left, were removed or were turned down): get_ride_locations still returns them.
  if (!rows.some((r) => r.isMe) && locations) {
    if (locations.myPickup) {
      pins.push({
        key: 'pickup:me',
        kind: 'pickup',
        label: own?.origin ?? 'Your pickup',
        point: locations.myPickup,
        badge: 'You',
      });
    }
    if (locations.myDropoff) {
      pins.push({
        key: 'dropoff:me',
        kind: 'dropoff',
        label: own?.destination ?? 'Your drop-off',
        point: locations.myDropoff,
        badge: 'You',
      });
    }
  }
  return { pins, rows };
}

/** What a screen reader hears for one person (the same facts as the map and the row). */
export function riderRowDescription(row: RiderPinRow, showStatus: boolean): string {
  const who = row.isMe ? 'You' : `Rider ${row.badge}, ${row.name}`;
  const status = showStatus
    ? row.status === 'pending'
      ? ', requested to join'
      : ', accepted'
    : '';
  const pickup = `Pickup ${row.pickup}, ${row.pickupOnMap ? 'shown on the map' : 'place name only'}`;
  const dropoff = `Drop-off ${row.dropoff}, ${row.dropoffOnMap ? 'shown on the map' : 'place name only'}`;
  return `${who}${status}. ${pickup}. ${dropoff}.`;
}
