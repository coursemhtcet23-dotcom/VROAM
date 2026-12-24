/**
 * Join requests (Task 06, changelog 007). `cancelled` is the database name for a request the
 * requester withdrew. A pending request reserves no seat; only acceptance adds a rider.
 */
import type { GeoPoint } from '../location/places';

export type JoinRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

/** The signed-in user's latest request on one ride (get_my_join_request). */
export interface MyJoinRequest {
  id: string;
  origin: string;
  destination: string;
  status: JoinRequestStatus;
  requestedAt: Date;
  respondedAt: Date | null;
}

/** One request in the creator's inbox (list_ride_requests). */
export interface RideRequest extends MyJoinRequest {
  requesterName: string;
  requesterPhotoUrl: string | null;
}

/** What request_to_join persisted: the request (null only if no request row exists) and status. */
export interface JoinOutcome {
  requestId: string | null;
  status: JoinRequestStatus;
}

export interface JoinRequestInput {
  /** Same key for every retry of one submission; see requestKey.ts. */
  requestKey: string;
  rideId: string;
  /** The requester's own pickup and drop-off labels. */
  origin: string;
  destination: string;
  /** Map pins confirmed in the picker; both are required (VROAM-23). */
  originPoint: GeoPoint;
  destinationPoint: GeoPoint;
  /**
   * True when the app showed the pin-sharing notice while these pins were set (VROAM-18).
   * Pins sent without it are never shown to anyone else.
   */
  shareNoticeShown?: boolean;
  /**
   * True when that notice also said the ride creator may copy the pins or open them in a cab
   * app to book the ride (VROAM-22). Pins sent without it are never copied or sent to a cab app.
   */
  cabNoticeShown?: boolean;
}

/** Matches request_to_join: labels are trimmed, 1-120 characters and different. */
export const REQUEST_LABEL_MAX = 120;

export type JoinLabelErrors = Partial<Record<'origin' | 'destination', string>>;

export const PICKUP_PIN_MISSING = 'Choose your pickup on the map.';
export const DROPOFF_PIN_MISSING = 'Choose your drop-off on the map.';

/**
 * Client-side check for instant feedback; the database enforces the same rules. Both places
 * must be confirmed on the map (VROAM-23): a name alone is not enough.
 */
export function validateJoinPlaces(
  origin: string,
  destination: string,
  originPoint: GeoPoint | null,
  destinationPoint: GeoPoint | null,
): JoinLabelErrors {
  const errors: JoinLabelErrors = {};
  const from = origin.trim();
  const to = destination.trim();
  if (!originPoint || !from) errors.origin = PICKUP_PIN_MISSING;
  else if (from.length > REQUEST_LABEL_MAX)
    errors.origin = `Use ${REQUEST_LABEL_MAX} characters or fewer.`;
  if (!destinationPoint || !to) errors.destination = DROPOFF_PIN_MISSING;
  else if (to.length > REQUEST_LABEL_MAX)
    errors.destination = `Use ${REQUEST_LABEL_MAX} characters or fewer.`;
  else if (from && from.toLowerCase() === to.toLowerCase()) {
    errors.destination = 'Your drop-off must be different from your pickup.';
  }
  return errors;
}

const statuses: readonly JoinRequestStatus[] = ['pending', 'accepted', 'rejected', 'cancelled'];

export const isJoinRequestStatus = (value: unknown): value is JoinRequestStatus =>
  typeof value === 'string' && (statuses as readonly string[]).includes(value);

const toDate = (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** Validates one get_my_join_request row. Exported for tests. */
export function parseMyJoinRequest(row: unknown): MyJoinRequest | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const requestedAt = toDate(r.requested_at);
  if (
    typeof r.id !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    !isJoinRequestStatus(r.status) ||
    !requestedAt
  ) {
    return null;
  }
  return {
    id: r.id,
    origin: r.origin,
    destination: r.destination,
    status: r.status,
    requestedAt,
    respondedAt: toDate(r.responded_at),
  };
}

/** Validates one list_ride_requests row. Exported for tests. */
export function parseRideRequest(row: unknown): RideRequest | null {
  const base = parseMyJoinRequest(row);
  if (!base || typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.requester_name !== 'string') return null;
  return {
    ...base,
    requesterName: r.requester_name,
    requesterPhotoUrl: typeof r.requester_photo_url === 'string' ? r.requester_photo_url : null,
  };
}

/** Validates the request_to_join row. Exported for tests. */
export function parseJoinOutcome(row: unknown): JoinOutcome | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  if (!isJoinRequestStatus(r.status)) return null;
  if (r.request_id !== null && typeof r.request_id !== 'string') return null;
  return { requestId: r.request_id, status: r.status };
}
