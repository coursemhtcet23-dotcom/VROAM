/**
 * Ride lobby and lifecycle (Task 07, changelog 008). Every change is one database function
 * that locks the ride first; screens only show what was committed.
 *
 *   open → locked        the acceptance that takes the last seat (before start)
 *   locked → open        a rider leaves or is removed before start
 *   open|locked → in_progress   the creator starts the ride (started_at is set)
 *   open|locked → cancelled     the creator cancels before start
 */
import type { MyJoinRequest } from './joinRequests';
import type { RideStatus } from './ridesRepository';

/** ride_members.status: `cancelled` is a rider who left, `removed` was removed by the creator. */
export type RideMemberStatus = 'active' | 'cancelled' | 'removed' | 'completed';

/** One active member in the creator's lobby (list_ride_members). */
export interface LobbyMember {
  id: string;
  name: string;
  photoUrl: string | null;
  origin: string;
  destination: string;
  isCreator: boolean;
  joinedAt: Date;
}

/** The signed-in user's own latest seat on a ride (get_my_ride_membership). */
export interface MyRideMembership {
  memberId: string;
  status: RideMemberStatus;
  origin: string;
  destination: string;
  leftAt: Date | null;
  ride: {
    origin: string;
    destination: string;
    departure: Date;
    status: RideStatus;
    creatorName: string;
  };
}

/** Leave, remove and cancel are only possible before the ride starts. */
export const isBeforeStart = (status: RideStatus) => status === 'open' || status === 'locked';

/**
 * What the signed-in user's seat on a ride amounts to, from the persisted request, membership
 * and ride status:
 *   removed       the creator removed them (Figma 14:61)
 *   rideCancelled the ride they were on or had requested was cancelled (14:69)
 *   pending / accepted / rejected / withdrawn   their request (Task 06 screens)
 *   left          they left before start (their accepted request is history)
 *   closed        their pending request was closed because the ride started
 *   none          no request or seat
 */
export type SeatState =
  | 'removed'
  | 'rideCancelled'
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'withdrawn'
  | 'left'
  | 'closed'
  | 'none';

export function seatState(
  rideStatus: RideStatus | null,
  request: MyJoinRequest | null,
  membership: MyRideMembership | null,
): SeatState {
  const status = rideStatus ?? membership?.ride.status ?? null;
  if (membership?.status === 'removed') return 'removed';
  const hadSeat = membership?.status === 'active';
  const wasWaiting = request?.status === 'pending' || request?.status === 'cancelled';
  if (status === 'cancelled' && (hadSeat || wasWaiting)) return 'rideCancelled';
  if (request?.status === 'pending') return 'pending';
  if (hadSeat || membership?.status === 'completed') return 'accepted';
  if (membership?.status === 'cancelled' && request?.status === 'accepted') return 'left';
  if (request?.status === 'rejected') return 'rejected';
  if (request?.status === 'cancelled') {
    return status !== null && !isBeforeStart(status) ? 'closed' : 'withdrawn';
  }
  if (request?.status === 'accepted') return 'accepted';
  return 'none';
}

/** "1 person", "3 people". */
export const peopleCount = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Copy for the start confirmation (Figma 2:50) from the committed seat counts. */
export function startConfirmationCopy(seatsLimit: number, filled: number) {
  const open = Math.max(0, seatsLimit - filled);
  const seats =
    open === 0
      ? `All ${seatsLimit} ${seatsLimit === 1 ? 'seat is' : 'seats are'} filled.`
      : `${filled} of ${seatsLimit} seats are filled. The ${open} remaining ${open === 1 ? 'seat' : 'seats'} will close,`;
  return {
    title: `Start this ride with\n${peopleCount(filled)}?`,
    description:
      open === 0
        ? `${seats} The fare will be split among ${peopleCount(filled)}.`
        : `${seats} and the fare will be split among ${peopleCount(filled)}.`,
  };
}

const memberStatuses: readonly RideMemberStatus[] = ['active', 'cancelled', 'removed', 'completed'];
const rideStatuses: readonly RideStatus[] = [
  'open',
  'locked',
  'in_progress',
  'awaiting_settlement',
  'completed',
  'cancelled',
];

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

export const isRideMemberStatus = (value: unknown): value is RideMemberStatus =>
  isOneOf(memberStatuses, value);
export const isRideStatus = (value: unknown): value is RideStatus => isOneOf(rideStatuses, value);

const toDate = (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const asRecord = (row: unknown) =>
  typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null;

/** Validates one list_ride_members row. Exported for tests. */
export function parseLobbyMember(row: unknown): LobbyMember | null {
  const r = asRecord(row);
  const joinedAt = r ? toDate(r.joined_at) : null;
  if (
    !r ||
    typeof r.id !== 'string' ||
    typeof r.display_name !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    typeof r.is_creator !== 'boolean' ||
    !joinedAt
  ) {
    return null;
  }
  return {
    id: r.id,
    name: r.display_name,
    photoUrl: typeof r.photo_url === 'string' ? r.photo_url : null,
    origin: r.origin,
    destination: r.destination,
    isCreator: r.is_creator,
    joinedAt,
  };
}

/** Validates the get_my_ride_membership row. Exported for tests. */
export function parseMyRideMembership(row: unknown): MyRideMembership | null {
  const r = asRecord(row);
  const departure = r ? toDate(r.ride_departure_time) : null;
  if (
    !r ||
    typeof r.member_id !== 'string' ||
    !isRideMemberStatus(r.status) ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    typeof r.ride_origin !== 'string' ||
    typeof r.ride_destination !== 'string' ||
    !isRideStatus(r.ride_status) ||
    typeof r.creator_name !== 'string' ||
    !departure
  ) {
    return null;
  }
  return {
    memberId: r.member_id,
    status: r.status,
    origin: r.origin,
    destination: r.destination,
    leftAt: toDate(r.left_at),
    ride: {
      origin: r.ride_origin,
      destination: r.ride_destination,
      departure,
      status: r.ride_status,
      creatorName: r.creator_name,
    },
  };
}
