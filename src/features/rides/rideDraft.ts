import type { GeoPoint } from '../location/places';
import { latestDeparture } from './departureTime';

export type RideType = 'cab' | 'auto' | 'bike';
/** `distance` exists in the schema but is not offered until its formula is approved. */
export type SplitMethod = 'equal' | 'distance';

export const MIN_SEATS = 1;
export const MAX_SEATS = 4;
export const ROUTE_LABEL_MAX = 120;
export const MEETING_POINT_MAX = 120;
export const NOTES_MAX = 500;

/** What the creator has entered so far, kept across the three steps. */
export interface RideDraft {
  communityIds: readonly string[];
  /** Names of the chosen communities, for the review summary only. */
  audienceNames: readonly string[];
  origin: string;
  destination: string;
  /**
   * Map pins confirmed in the picker; null until the place is chosen on the map. Both are
   * required to post (VROAM-23); `origin`/`destination` are the names kept with them.
   */
  originPoint: GeoPoint | null;
  destinationPoint: GeoPoint | null;
  departure: Date | null;
  /** Total people including the creator. */
  seats: number;
  rideType: RideType;
  splitMethod: SplitMethod;
  meetingPoint: string;
  notes: string;
}

export const emptyDraft = (): RideDraft => ({
  communityIds: [],
  audienceNames: [],
  origin: '',
  destination: '',
  originPoint: null,
  destinationPoint: null,
  departure: null,
  seats: MAX_SEATS,
  rideType: 'cab',
  splitMethod: 'equal',
  meetingPoint: '',
  notes: '',
});

export type DetailsField =
  | 'origin'
  | 'destination'
  | 'departure'
  | 'seats'
  | 'rideType'
  | 'splitMethod'
  | 'meetingPoint'
  | 'notes';

export type DetailsErrors = Partial<Record<DetailsField, string>>;

export const ORIGIN_PIN_MISSING = 'Choose where the ride starts on the map.';
export const DESTINATION_PIN_MISSING = 'Choose where the ride ends on the map.';

/**
 * Client-side mirror of create_ride_with_locations' checks, for field-level feedback. Both
 * places must be confirmed on the map (VROAM-23); the database refuses a ride without them.
 */
export function validateDetails(draft: RideDraft, now: Date = new Date()): DetailsErrors {
  const errors: DetailsErrors = {};
  const origin = draft.origin.trim();
  const destination = draft.destination.trim();

  if (!draft.originPoint || !origin) errors.origin = ORIGIN_PIN_MISSING;
  else if (origin.length > ROUTE_LABEL_MAX)
    errors.origin = `Keep this under ${ROUTE_LABEL_MAX} characters.`;

  if (!draft.destinationPoint || !destination) errors.destination = DESTINATION_PIN_MISSING;
  else if (destination.length > ROUTE_LABEL_MAX)
    errors.destination = `Keep this under ${ROUTE_LABEL_MAX} characters.`;
  else if (origin && origin.toLowerCase() === destination.toLowerCase())
    errors.destination = 'Destination must be different from the starting point.';

  if (!draft.departure) errors.departure = 'Choose a departure date and time.';
  else if (draft.departure.getTime() <= now.getTime())
    errors.departure = 'Choose a time in the future.';
  else if (draft.departure.getTime() > latestDeparture(now).getTime())
    errors.departure = 'Rides can be posted up to 30 days ahead.';

  if (!Number.isInteger(draft.seats) || draft.seats < MIN_SEATS || draft.seats > MAX_SEATS)
    errors.seats = 'Choose 1 to 4 people, including you.';

  if (!['cab', 'auto', 'bike'].includes(draft.rideType)) errors.rideType = 'Choose a ride type.';
  if (draft.splitMethod !== 'equal')
    errors.splitMethod = 'Distance-based split isn’t available yet. Choose Equal split.';

  if (draft.meetingPoint.trim().length > MEETING_POINT_MAX)
    errors.meetingPoint = `Keep this under ${MEETING_POINT_MAX} characters.`;
  if (draft.notes.trim().length > NOTES_MAX)
    errors.notes = `Keep this under ${NOTES_MAX} characters.`;

  return errors;
}

export function validateAudience(communityIds: readonly string[]): string | null {
  return communityIds.length === 0 ? 'Choose at least one community.' : null;
}

export const hasErrors = (errors: DetailsErrors) => Object.keys(errors).length > 0;
