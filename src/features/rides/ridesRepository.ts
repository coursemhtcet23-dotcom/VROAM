import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';
import { toDepartureIso } from './departureTime';
import type { RideDraft, RideType, SplitMethod } from './rideDraft';

export type RideStatus =
  'open' | 'locked' | 'in_progress' | 'awaiting_settlement' | 'completed' | 'cancelled';

/** A ride as persisted, read back from the database after posting. */
export interface MyRide {
  id: string;
  origin: string;
  destination: string;
  departure: Date;
  seatsLimit: number;
  rideType: RideType;
  splitMethod: SplitMethod;
  meetingPoint: string | null;
  notes: string | null;
  status: RideStatus;
  /** Active ride members, the creator included. Pending requests never count. */
  filledSeats: number;
  audienceNames: string[];
}

export type RideErrorKind =
  | 'route'
  | 'departure'
  | 'seats'
  | 'audience'
  | 'splitMethod'
  | 'rideType'
  | 'details'
  | 'notFound'
  | 'offline'
  | 'sessionExpired'
  | 'profileMissing'
  | 'forbidden'
  | 'unknown';

export interface RideError {
  kind: RideErrorKind;
  message: string;
}

export type RideResult<T> = { ok: true; data: T } | { ok: false; error: RideError };

const messages: Record<RideErrorKind, string> = {
  route:
    'Check the starting point and destination: they must be different and under 120 characters.',
  departure: 'Choose a departure time in the future, up to 30 days ahead.',
  seats: 'Choose 1 to 4 people, including you.',
  audience:
    'You can only share a ride with communities you’re an active member of. Check the audience and try again.',
  splitMethod: 'Distance-based split isn’t available yet. Choose Equal split.',
  rideType: 'Choose Cab, Auto or Bike.',
  details: 'The meeting point or note is too long.',
  notFound: 'This ride couldn’t be found.',
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  profileMissing: 'Finish setting up your profile before posting a ride.',
  forbidden: 'You don’t have permission to do that.',
  unknown: 'Something went wrong. Please try again.',
};

/** Error codes raised by changelog 005's create_ride/get_my_ride. */
const rideCodes: Record<string, RideErrorKind> = {
  VRR01: 'route',
  VRR02: 'departure',
  VRR03: 'seats',
  VRR04: 'audience',
  VRR05: 'splitMethod',
  VRR06: 'rideType',
  VRR07: 'details',
  VRR10: 'notFound',
};

/** Exported for tests. */
export function toRideError(error: Pick<PostgrestError, 'code' | 'message'>): RideError {
  const rideKind = rideCodes[error.code];
  if (rideKind) return { kind: rideKind, message: messages[rideKind] };
  const general = toRepositoryError(error).kind;
  const kind: RideErrorKind =
    general === 'offline' ||
    general === 'sessionExpired' ||
    general === 'profileMissing' ||
    general === 'forbidden'
      ? general
      : 'unknown';
  return { kind, message: messages[kind] };
}

const fail = <T>(error: Pick<PostgrestError, 'code' | 'message'>): RideResult<T> => ({
  ok: false,
  error: toRideError(error),
});

const unexpected = <T>(): RideResult<T> => ({
  ok: false,
  error: { kind: 'unknown', message: messages.unknown },
});

const rideTypes: readonly RideType[] = ['cab', 'auto', 'bike'];
const splitMethods: readonly SplitMethod[] = ['equal', 'distance'];
const statuses: readonly RideStatus[] = [
  'open',
  'locked',
  'in_progress',
  'awaiting_settlement',
  'completed',
  'cancelled',
];
const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);
const toCount = (value: unknown) => (typeof value === 'string' ? Number(value) : value);

/** Validates one get_my_ride row. Exported for tests. */
export function parseMyRide(row: unknown): MyRide | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const filled = toCount(r.filled_seats);
  const departure = typeof r.departure_time === 'string' ? new Date(r.departure_time) : null;
  if (
    typeof r.id !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    !departure ||
    Number.isNaN(departure.getTime()) ||
    typeof r.seats_limit !== 'number' ||
    !isOneOf(rideTypes, r.ride_type) ||
    !isOneOf(splitMethods, r.split_method) ||
    !isOneOf(statuses, r.status) ||
    typeof filled !== 'number' ||
    !Number.isInteger(filled) ||
    !Array.isArray(r.audience_names) ||
    !r.audience_names.every((n): n is string => typeof n === 'string')
  ) {
    return null;
  }
  return {
    id: r.id,
    origin: r.origin,
    destination: r.destination,
    departure,
    seatsLimit: r.seats_limit,
    rideType: r.ride_type,
    splitMethod: r.split_method,
    meetingPoint: typeof r.meeting_point === 'string' ? r.meeting_point : null,
    notes: typeof r.notes === 'string' ? r.notes : null,
    status: r.status,
    filledSeats: filled,
    audienceNames: r.audience_names,
  };
}

export interface CreateRideInput {
  /** Same key for every retry of one post; see requestKey.ts. */
  requestKey: string;
  draft: RideDraft;
}

export interface RidesRepository {
  /** Resolves only after the database committed the ride; returns its id. */
  createRide(input: CreateRideInput): Promise<RideResult<string>>;
  getMyRide(rideId: string): Promise<RideResult<MyRide>>;
}

/** Ride data access. All writes go through create_ride (changelog 005). */
export function createRidesRepository(client: SupabaseClient): RidesRepository {
  return {
    async createRide({ requestKey, draft }) {
      if (!draft.departure)
        return { ok: false, error: toRideError({ code: 'VRR02', message: '' }) };
      const { data, error } = await client.rpc('create_ride', {
        p_client_request_id: requestKey,
        p_origin: draft.origin,
        p_destination: draft.destination,
        p_departure_time: toDepartureIso(draft.departure),
        p_seats_limit: draft.seats,
        p_ride_type: draft.rideType,
        p_split_method: draft.splitMethod,
        p_meeting_point: draft.meetingPoint,
        p_notes: draft.notes,
        p_community_ids: draft.communityIds,
      });
      if (error) return fail(error);
      return typeof data === 'string' ? { ok: true, data } : unexpected();
    },

    async getMyRide(rideId) {
      const { data, error } = await client.rpc('get_my_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      const ride = Array.isArray(data) && data.length === 1 ? parseMyRide(data[0]) : null;
      return ride ? { ok: true, data: ride } : unexpected();
    },
  };
}
