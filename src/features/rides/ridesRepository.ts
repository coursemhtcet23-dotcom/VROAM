import type { DatabaseFunctions } from '../../platform/backend';
import type { GeoPoint } from '../location/places';
import {
  contactDetailsRefusal,
  toRepositoryError,
  type DatabaseError,
} from '../onboarding/onboardingRepository';
import { toDepartureIso } from './departureTime';
import type { RideDraft, RideType, SplitMethod } from './rideDraft';
import {
  parseJoinOutcome,
  parseMyJoinRequest,
  parseRideRequest,
  isJoinRequestStatus,
  type JoinOutcome,
  type JoinRequestInput,
  type JoinRequestStatus,
  type MyJoinRequest,
  type RideRequest,
} from './joinRequests';
import { parseFareSplit, type FareSplit } from './fares';
import {
  parseMeterRide,
  type CollectorAnswer,
  type FareFlow,
  type HandOverInput,
  type MeterAmountInput,
  type MeterRideState,
  type MeterStopInput,
} from './meter';
import { dayWindow, normalizedSearch, type RideFilters } from './rideFilters';
import {
  isRideMemberStatus,
  parseLobbyMember,
  parseMyRideMembership,
  type LobbyMember,
  type MyRideMembership,
  type RideMemberStatus,
} from './rideLifecycle';
import type { StoredRideType } from './rideSummary';
import {
  isPaymentStatus,
  parseMyPayment,
  parsePaymentQr,
  parseSettlement,
  parseUpiHandoff,
  type MyPayment,
  type PaymentMethod,
  type PaymentQr,
  type PaymentStatus,
  type Settlement,
  type UpiHandoff,
} from './settlement';
import {
  NOTIFICATION_PAGE_SIZE,
  parseNotification,
  type NotificationCursor,
  type NotificationPage,
} from './notifications';
import {
  HISTORY_PAGE_SIZE,
  parseHistoryRide,
  parsePaymentHistoryItem,
  type HistoryCursor,
  type HistoryPage,
  type HistoryRide,
  type HistoryScope,
  type PaymentHistoryItem,
} from './rideHistory';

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

/** A ride in a community feed (list_community_rides, changelog 006): public fields only. */
export interface FeedRide {
  id: string;
  origin: string;
  destination: string;
  departure: Date;
  seatsLimit: number;
  rideType: StoredRideType;
  splitMethod: SplitMethod;
  /** Active ride members, the creator included. Pending requests never count. */
  filledSeats: number;
  creatorName: string;
  creatorPhotoUrl: string | null;
  isCreator: boolean;
  /** Audience communities the viewer belongs to (all of them for the creator). */
  audienceNames: string[];
}

/** Keyset cursor; the departure is kept as the database sent it so no precision is lost. */
export interface FeedCursor {
  afterDeparture: string;
  afterId: string;
}

export interface FeedPage {
  rides: FeedRide[];
  /** Null when there are no more pages. */
  nextCursor: FeedCursor | null;
}

/** Why a ride can or can't take new riders (get_ride, changelog 006). */
export type RideAvailability =
  | 'open'
  | 'full'
  | 'departed'
  | 'locked'
  | 'in_progress'
  | 'awaiting_settlement'
  | 'completed'
  | 'cancelled';

export type RideViewerRole = 'creator' | 'rider' | 'community';

/** One ride opened from the feed, history or a deep link. */
export interface RideDetail extends FeedRide {
  status: RideStatus;
  notes: string | null;
  /** Only returned to the creator and accepted riders. */
  meetingPoint: string | null;
  viewerRole: RideViewerRole;
  availability: RideAvailability;
  /** True only for a community viewer of an open, future ride with seats left. */
  joinable: boolean;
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
  | 'notMember'
  | 'filters'
  | 'joinLabels'
  | 'location'
  | 'ownRide'
  | 'notOpen'
  | 'alreadyRider'
  | 'declined'
  | 'full'
  | 'withdrawn'
  | 'alreadyDecided'
  | 'ineligible'
  | 'requestNotFound'
  | 'rideStarted'
  | 'creatorSeat'
  | 'notRider'
  | 'riderLeft'
  | 'removed'
  | 'fareAmount'
  | 'fareNotReady'
  | 'fareFinalized'
  | 'distanceMissing'
  | 'fareLocked'
  | 'notPayer'
  | 'notSettling'
  | 'upiUnavailable'
  | 'paymentMethod'
  | 'paymentChange'
  | 'paymentsOutstanding'
  | 'paymentMismatch'
  | 'paymentHistory'
  | 'notificationNotFound'
  | 'meterNotActive'
  | 'notCollector'
  | 'rideChanged'
  | 'meterAmount'
  | 'meterPeople'
  | 'meterCorrection'
  | 'nextCollector'
  | 'meterPayment'
  | 'flowLocked'
  | 'accountRestricted'
  | 'otherAccountRestricted'
  | 'offline'
  | 'sessionExpired'
  | 'profileMissing'
  | 'contactMissing'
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
  notMember: 'You’re not an active member of this community, so its rides aren’t shown.',
  filters: 'Those filters aren’t valid. Clear them and try again.',
  joinLabels: 'Check your pickup and drop-off: they must be different and under 120 characters.',
  location: 'A place isn’t pinned on the map. Choose both places on the map, then try again.',
  ownRide: 'You can’t request to join your own ride.',
  notOpen: 'This ride isn’t taking riders any more.',
  alreadyRider: 'This rider is already on the ride.',
  declined: 'Your earlier request for this ride was declined, so you can’t request it again.',
  full: 'The last seat was taken. No seat was reserved.',
  withdrawn: 'The rider withdrew this request.',
  alreadyDecided: 'This request already has a different outcome.',
  ineligible: 'This rider is no longer a member of any community the ride is shared with.',
  requestNotFound: 'This request couldn’t be found.',
  rideStarted:
    'This ride has already started, ended or been cancelled, so that isn’t possible now.',
  creatorSeat: 'As the creator you can’t leave or remove yourself. Cancel the ride instead.',
  notRider: 'You’re not a rider on this ride.',
  riderLeft: 'This rider already left the ride.',
  removed: 'The host removed you from this ride, so you can’t request it again.',
  fareAmount: 'Enter a fare of more than ₹0, up to ₹99,999,999.99, with at most 2 decimal places.',
  fareNotReady:
    'The fare can only be entered after the ride has started, and only once. Check the ride’s status.',
  fareFinalized: 'The fare for this ride has already been confirmed, so it can’t be changed.',
  distanceMissing:
    'Distance-based split needs a recorded distance for every rider, and some are missing. VROAM never estimates distances, so this fare can’t be split yet.',
  fareLocked: 'This fare split is final and can’t be changed.',
  notPayer: 'You don’t owe a share on this ride.',
  notSettling: 'This ride isn’t being settled right now, so payments can’t change.',
  upiUnavailable:
    'The creator hasn’t added a valid UPI ID, so you can’t pay them by UPI. Pay in cash instead.',
  paymentMethod: 'Choose UPI or cash.',
  paymentChange: 'This payment has moved on since you opened it. Check its status and try again.',
  paymentsOutstanding: 'Confirm every rider’s payment before ending the ride.',
  paymentMismatch: 'This payment doesn’t match the ride’s rider and creator.',
  paymentHistory: 'Payment history can’t be changed.',
  notificationNotFound: 'This notification is no longer available.',
  meterNotActive: 'This ride isn’t being paid for as people get off right now.',
  notCollector: 'Only the person paying the driver can do this.',
  rideChanged:
    'Someone just updated this ride. Check the latest amount and people, then try again.',
  meterAmount: 'The amount can’t be lower than the last one recorded on this ride.',
  meterPeople: 'Those people can’t get on or off now. Check who’s in the auto and try again.',
  meterCorrection:
    'This stop can’t be corrected any more, because a payment from it was already received or someone else is paying the driver now.',
  nextCollector: 'Choose someone who is still in the auto and agreed to pay the driver.',
  meterPayment: 'This payment has moved on since you opened it. Check its status and try again.',
  flowLocked: 'The way this ride is paid for can’t change any more.',
  accountRestricted:
    'Your account is restricted, so you can’t post rides or request seats. Rides you’re already on, and their payments, still work. Contact the VROAM team if you think this is a mistake.',
  otherAccountRestricted:
    'This can’t be done right now because the other person’s account is restricted.',
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  profileMissing: 'Finish setting up your profile before posting a ride.',
  contactMissing:
    'Add your phone number and UPI ID first. They’re required to post a ride or request a seat.',
  forbidden: 'You don’t have permission to do that.',
  unknown: 'Something went wrong. Please try again.',
};

/**
 * Error codes raised by changelogs 005 (creation), 006 (discovery), 007 (join requests),
 * 008 (lifecycle), 009 (fares), 010 (settlement), 011 (notifications and history) and 012
 * (account status), plus 016 (map locations) and 025 (pay when you get off).
 */
const rideCodes: Record<string, RideErrorKind> = {
  VRR01: 'route',
  VRR02: 'departure',
  VRR03: 'seats',
  VRR04: 'audience',
  VRR05: 'splitMethod',
  VRR06: 'rideType',
  VRR07: 'details',
  VRR10: 'notFound',
  VRR11: 'notMember',
  VRR12: 'filters',
  VRQ01: 'joinLabels',
  VRQ02: 'ownRide',
  VRQ03: 'notOpen',
  VRQ04: 'alreadyRider',
  VRQ05: 'declined',
  VRQ06: 'full',
  VRQ07: 'withdrawn',
  VRQ08: 'alreadyDecided',
  VRQ09: 'ineligible',
  VRQ10: 'requestNotFound',
  VRQ11: 'removed',
  VRL01: 'rideStarted',
  VRL02: 'creatorSeat',
  VRL03: 'notRider',
  VRL04: 'riderLeft',
  VRF01: 'fareAmount',
  VRF02: 'fareNotReady',
  VRF03: 'fareFinalized',
  VRF04: 'distanceMissing',
  VRF05: 'fareLocked',
  VRP01: 'notPayer',
  VRP02: 'notSettling',
  VRP03: 'upiUnavailable',
  VRP04: 'paymentMethod',
  VRP05: 'paymentChange',
  VRP06: 'paymentsOutstanding',
  VRP07: 'paymentMismatch',
  VRP08: 'paymentHistory',
  VRN01: 'notificationNotFound',
  VRX01: 'meterNotActive',
  VRX02: 'notCollector',
  VRX03: 'rideChanged',
  VRX04: 'meterAmount',
  VRX05: 'meterPeople',
  VRX06: 'meterCorrection',
  VRX07: 'nextCollector',
  VRX08: 'meterPayment',
  VRX09: 'flowLocked',
  VRU01: 'accountRestricted',
  VRU02: 'otherAccountRestricted',
  VRG01: 'location',
};

/** Exported for tests. */
export function toRideError(error: DatabaseError): RideError {
  // VROAM-25: P0002 with hint VRK01 (older apps read it as "finish setting up your profile").
  if (contactDetailsRefusal(error) === 'contactMissing') {
    return { kind: 'contactMissing', message: messages.contactMissing };
  }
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

const fail = <T>(error: DatabaseError): RideResult<T> => ({
  ok: false,
  error: toRideError(error),
});

/** Parses every row, or returns null if the response isn't a list or any row is malformed. */
function parseRows<T>(data: unknown, parse: (row: unknown) => T | null): T[] | null {
  if (!Array.isArray(data)) return null;
  const items: T[] = [];
  for (const row of data) {
    const item = parse(row);
    if (!item) return null;
    items.push(item);
  }
  return items;
}

const isCount = (data: unknown): data is number =>
  typeof data === 'number' && Number.isSafeInteger(data) && data >= 0;

const unexpected = <T>(): RideResult<T> => ({
  ok: false,
  error: { kind: 'unknown', message: messages.unknown },
});

/** Arguments every meter function that takes an amount shares (changelog 025). */
const meterAmountArgs = (input: MeterAmountInput) => ({
  p_ride_id: input.rideId,
  p_client_id: input.requestKey,
  p_version: input.version,
  p_amount_paise: input.amountPaise,
});
const recorded = (data: unknown, error: DatabaseError | null): RideResult<null> =>
  error ? fail(error) : data === 'recorded' ? { ok: true, data: null } : unexpected();
const dueStatus = (data: unknown, error: DatabaseError | null): RideResult<PaymentStatus> =>
  error ? fail(error) : isPaymentStatus(data) ? { ok: true, data } : unexpected();
const collectorAnswer = (
  data: unknown,
  error: DatabaseError | null,
): RideResult<CollectorAnswer> =>
  error
    ? fail(error)
    : data === 'asked' || data === 'agreed' || data === 'moved' || data === 'declined'
      ? { ok: true, data }
      : unexpected();

const rideTypes: readonly RideType[] = ['cab', 'auto', 'bike'];
const storedRideTypes: readonly StoredRideType[] = [...rideTypes, 'other'];
const availabilities: readonly RideAvailability[] = [
  'open',
  'full',
  'departed',
  'locked',
  'in_progress',
  'awaiting_settlement',
  'completed',
  'cancelled',
];
const viewerRoles: readonly RideViewerRole[] = ['creator', 'rider', 'community'];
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

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((n) => typeof n === 'string');
const toDate = (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** Validates one list_community_rides row. Exported for tests. */
export function parseFeedRide(row: unknown): FeedRide | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const filled = toCount(r.filled_seats);
  const departure = toDate(r.departure_time);
  if (
    typeof r.id !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    !departure ||
    typeof r.seats_limit !== 'number' ||
    !isOneOf(storedRideTypes, r.ride_type) ||
    !isOneOf(splitMethods, r.split_method) ||
    typeof filled !== 'number' ||
    !Number.isInteger(filled) ||
    typeof r.creator_name !== 'string' ||
    typeof r.is_creator !== 'boolean' ||
    !isStringArray(r.audience_names)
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
    filledSeats: filled,
    creatorName: r.creator_name,
    creatorPhotoUrl: typeof r.creator_photo_url === 'string' ? r.creator_photo_url : null,
    isCreator: r.is_creator,
    audienceNames: r.audience_names,
  };
}

/** Validates one get_ride row. Exported for tests. */
export function parseRideDetail(row: unknown): RideDetail | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const base = parseFeedRide({ ...r, is_creator: r.viewer_role === 'creator' });
  if (
    !base ||
    !isOneOf(statuses, r.status) ||
    !isOneOf(viewerRoles, r.viewer_role) ||
    !isOneOf(availabilities, r.availability) ||
    typeof r.joinable !== 'boolean'
  ) {
    return null;
  }
  return {
    ...base,
    status: r.status,
    notes: typeof r.notes === 'string' ? r.notes : null,
    meetingPoint: typeof r.meeting_point === 'string' ? r.meeting_point : null,
    viewerRole: r.viewer_role,
    availability: r.availability,
    joinable: r.joinable,
  };
}

/**
 * Coordinate arguments of the *_with_locations functions (changelog 016). Every new ride and
 * seat request sends both pins (VROAM-23); the database refuses one without them.
 */
export function pointArgs(origin: GeoPoint, destination: GeoPoint) {
  return {
    p_origin_lat: origin.lat,
    p_origin_lng: origin.lng,
    p_destination_lat: destination.lat,
    p_destination_lng: destination.lng,
  };
}

/** Rides per feed page; a full page means there may be more. */
export const FEED_PAGE_SIZE = 20;

export interface CreateRideInput {
  /** Same key for every retry of one post; see requestKey.ts. */
  requestKey: string;
  draft: RideDraft;
}

export interface RidesRepository {
  /** Resolves only after the database committed the ride; returns its id. */
  createRide(input: CreateRideInput): Promise<RideResult<string>>;
  getMyRide(rideId: string): Promise<RideResult<MyRide>>;
  /** Open, future rides shared with a community the caller is an active member of. */
  listCommunityRides(
    communityId: string,
    filters: RideFilters,
    cursor: FeedCursor | null,
    now?: Date,
  ): Promise<RideResult<FeedPage>>;
  /** A ride the caller may see (creator, accepted rider, or audience member); else notFound. */
  getRide(rideId: string): Promise<RideResult<RideDetail>>;
  /** Persisted outcome of a join request; retries with the same key never duplicate it. */
  requestToJoin(input: JoinRequestInput): Promise<RideResult<JoinOutcome>>;
  /** Withdraws the caller's own pending request; resolves with the persisted status. */
  withdrawJoinRequest(requestId: string): Promise<RideResult<JoinRequestStatus>>;
  /** Creator only. Acceptance is atomic and capacity-checked in the database. */
  respondToJoinRequest(requestId: string, accept: boolean): Promise<RideResult<JoinRequestStatus>>;
  /** Creator only: every request on the ride, pending first. */
  listRideRequests(rideId: string): Promise<RideResult<RideRequest[]>>;
  /** The caller's latest request on the ride, or null if they never requested it. */
  getMyJoinRequest(rideId: string): Promise<RideResult<MyJoinRequest | null>>;
  /** Creator only: open or locked → in_progress. Retrying an earlier start resolves again. */
  startRide(rideId: string): Promise<RideResult<'in_progress'>>;
  /** Rider only, before start. Resolves with the caller's persisted seat status. */
  leaveRide(rideId: string): Promise<RideResult<RideMemberStatus>>;
  /** Creator only, before start. */
  removeRideMember(memberId: string): Promise<RideResult<'removed'>>;
  /** Creator only, while open or locked. */
  cancelRide(rideId: string): Promise<RideResult<'cancelled'>>;
  /** Creator only: active members, creator first. */
  listRideMembers(rideId: string): Promise<RideResult<LobbyMember[]>>;
  /** The caller's own latest seat on the ride (any status), or null if they never had one. */
  getMyRideMembership(rideId: string): Promise<RideResult<MyRideMembership | null>>;
  /** Creator only, while in progress: the exact split the database would store for this fare. */
  previewRideFare(rideId: string, farePaise: number): Promise<RideResult<FareSplit>>;
  /**
   * Creator only, while in progress: commits the fare and every share atomically and moves the
   * ride to awaiting_settlement. Retrying with the same amount resolves with already_finalized.
   */
  finalizeRideFare(
    rideId: string,
    farePaise: number,
  ): Promise<RideResult<'finalized' | 'already_finalized'>>;
  /** The committed split for the creator and riders who travelled; null before it is entered. */
  getRideFare(rideId: string): Promise<RideResult<FareSplit | null>>;
  /** The caller's own share and payment as a rider; null when they owe nothing (yet). */
  getMyPayment(rideId: string): Promise<RideResult<MyPayment | null>>;
  /**
   * Rider: the creator's UPI ID, name and exact amount for copy-and-pay, recording a pending
   * UPI payment. The only call that gives a rider the creator's UPI ID; it confirms nothing.
   */
  startUpiPayment(rideId: string): Promise<RideResult<UpiHandoff>>;
  /** Rider: reports having paid. Not proof of payment; the creator confirms. */
  reportPayment(rideId: string, method: PaymentMethod): Promise<RideResult<PaymentStatus>>;
  /** Rider: withdraws a pending payment or an unconfirmed report. */
  cancelPayment(rideId: string): Promise<RideResult<PaymentStatus>>;
  /** Creator only: confirms a reported or disputed payment after checking they received it. */
  confirmPayment(paymentId: string): Promise<RideResult<PaymentStatus>>;
  /** Creator only: marks a reported payment as not received. */
  disputePayment(paymentId: string): Promise<RideResult<PaymentStatus>>;
  /** Creator only: per-rider payment status and reconciled totals. */
  getSettlement(rideId: string): Promise<RideResult<Settlement>>;
  /**
   * Creator only, while the ride is awaiting settlement: their own UPI ID and each unpaid
   * rider's exact amount, for a payment QR on the creator's screen. Changes no payment.
   */
  getPaymentQr(rideId: string): Promise<RideResult<PaymentQr[]>>;
  /** Creator only: ends the ride once every rider payment is creator-confirmed. */
  completeRide(rideId: string): Promise<RideResult<'completed'>>;
  /** The caller's own notifications, newest first. */
  listNotifications(cursor: NotificationCursor | null): Promise<RideResult<NotificationPage>>;
  countUnreadNotifications(): Promise<RideResult<number>>;
  /** Marks one of the caller's notifications read; repeating keeps the first read time. */
  markNotificationRead(notificationId: string): Promise<RideResult<Date>>;
  /** Marks every unread notification read; returns how many changed. */
  markAllNotificationsRead(): Promise<RideResult<number>>;
  /** Rides the caller created or had a seat on: still under way ('active') or not ('past'). */
  listMyRides(
    scope: HistoryScope,
    cursor: HistoryCursor | null,
  ): Promise<RideResult<HistoryPage<HistoryRide>>>;
  /**
   * Everything the caller owes or is owed: fare shares, and on autos paid for as people get
   * off, each amount between two people.
   */
  listPaymentHistory(
    cursor: HistoryCursor | null,
  ): Promise<RideResult<HistoryPage<PaymentHistoryItem>>>;
  countCompletedRides(): Promise<RideResult<number>>;

  // Pay when you get off (changelog 025, docs/METER_SPLIT_SPEC.md).
  /** For people on the ride: how it is paid for and, on a metered auto, its state. */
  getMeterRide(rideId: string): Promise<RideResult<MeterRideState>>;
  /** Creator: they opened Uber for this ride. A hint for the default only; proves no booking. */
  noteUberOpened(rideId: string): Promise<RideResult<null>>;
  /** Creator, until someone gets off: pay as people get off, or one total fare. */
  setFareFlow(rideId: string, flow: FareFlow): Promise<RideResult<FareFlow>>;
  /** Collector, before the first stop: whether someone accepted is in the auto yet. */
  setInAuto(
    rideId: string,
    version: number,
    memberId: string,
    inAuto: boolean,
  ): Promise<RideResult<null>>;
  /** People get off (or on) while the collector stays. Retrying with the same key is safe. */
  recordMeterStop(input: MeterStopInput): Promise<RideResult<null>>;
  /** Collector: changes the latest stop's amount, or undoes the stop (null). */
  correctMeterStop(
    rideId: string,
    version: number,
    amountPaise: number | null,
  ): Promise<RideResult<null>>;
  /** Collector: asks someone in the auto to pay the driver instead. */
  proposeCollector(
    rideId: string,
    memberId: string,
    agreedInPerson: boolean,
  ): Promise<RideResult<CollectorAnswer>>;
  respondToCollectorRole(rideId: string, accept: boolean): Promise<RideResult<CollectorAnswer>>;
  /** The collector gets off and someone still in the auto pays the driver from here. */
  handOverCollector(input: HandOverInput): Promise<RideResult<null>>;
  /** Someone in the auto takes over from a collector who already got off. */
  takeOverCollector(input: MeterAmountInput): Promise<RideResult<null>>;
  /** Collector: the final amount. It can't be changed afterwards. */
  finishMeterRide(
    input: MeterAmountInput,
  ): Promise<RideResult<'awaiting_settlement' | 'completed'>>;
  /** Payer: says they paid. Not proof; the person owed confirms. */
  reportMeterDue(dueId: string, method: PaymentMethod): Promise<RideResult<PaymentStatus>>;
  /** Payer: withdraws an unconfirmed report. */
  withdrawMeterReport(dueId: string): Promise<RideResult<PaymentStatus>>;
  /** The person owed: received it in full. Final. */
  confirmMeterDue(dueId: string): Promise<RideResult<PaymentStatus>>;
  /** The person owed: a reported payment hasn't arrived. */
  disputeMeterDue(dueId: string): Promise<RideResult<PaymentStatus>>;
  /** Payer: the UPI ID and exact amount to pay. Changes nothing. */
  startMeterUpiPayment(dueId: string): Promise<RideResult<UpiHandoff>>;
  /** The person owed: their own UPI ID with each open amount, for a QR on their screen. */
  getMeterQr(rideId: string): Promise<RideResult<PaymentQr[]>>;
}

/**
 * Ride data access. Rides are posted through create_ride_with_locations (changelogs 005, 016
 * and 020: both places pinned); discovery reads go
 * through list_community_rides/get_ride (changelog 006), which enforce visibility; join
 * requests go through the changelog 007 functions, lifecycle changes through changelog 008,
 * fare entry through changelog 009 and settlement through changelog 010 (amounts always
 * travel as integer paise).
 */
export function createRidesRepository(client: DatabaseFunctions): RidesRepository {
  return {
    async createRide({ requestKey, draft }) {
      if (!draft.departure)
        return { ok: false, error: toRideError({ code: 'VRR02', message: '' }) };
      // Both places must be pinned (VROAM-23); the database checks this too.
      if (!draft.originPoint || !draft.destinationPoint)
        return { ok: false, error: toRideError({ code: 'VRG01', message: '' }) };
      const { data, error } = await client.rpc('create_ride_with_locations', {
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
        ...pointArgs(draft.originPoint, draft.destinationPoint),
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

    async listCommunityRides(communityId, filters, cursor, now = new Date()) {
      const window = dayWindow(filters.day, now);
      const { data, error } = await client.rpc('list_community_rides', {
        p_community_id: communityId,
        p_search: normalizedSearch(filters.search) || null,
        p_departure_from: window ? toDepartureIso(window.from) : null,
        p_departure_before: window ? toDepartureIso(window.before) : null,
        p_ride_type: filters.rideType,
        p_min_seats: filters.minSeats,
        p_after_departure: cursor?.afterDeparture ?? null,
        p_after_id: cursor?.afterId ?? null,
        p_limit: FEED_PAGE_SIZE,
      });
      if (error) return fail(error);
      if (!Array.isArray(data)) return unexpected();
      const rides: FeedRide[] = [];
      for (const row of data) {
        const ride = parseFeedRide(row);
        if (!ride) return unexpected();
        rides.push(ride);
      }
      const lastRow: unknown = data[data.length - 1];
      const last =
        typeof lastRow === 'object' && lastRow !== null
          ? (lastRow as Record<string, unknown>)
          : null;
      const nextCursor =
        rides.length === FEED_PAGE_SIZE &&
        last &&
        typeof last.departure_time === 'string' &&
        typeof last.id === 'string'
          ? { afterDeparture: last.departure_time, afterId: last.id }
          : null;
      return { ok: true, data: { rides, nextCursor } };
    },

    async getRide(rideId) {
      const { data, error } = await client.rpc('get_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      const ride = Array.isArray(data) && data.length === 1 ? parseRideDetail(data[0]) : null;
      return ride ? { ok: true, data: ride } : unexpected();
    },

    async requestToJoin({
      requestKey,
      rideId,
      origin,
      destination,
      originPoint,
      destinationPoint,
      shareNoticeShown = false,
      cabNoticeShown = false,
    }) {
      const { data, error } = await client.rpc('request_to_join_with_cab_notice', {
        p_client_request_id: requestKey,
        p_ride_id: rideId,
        p_origin: origin,
        p_destination: destination,
        ...pointArgs(originPoint, destinationPoint),
        p_share_notice_shown: shareNoticeShown,
        p_cab_notice_shown: cabNoticeShown,
      });
      if (error) return fail(error);
      const outcome = Array.isArray(data) && data.length === 1 ? parseJoinOutcome(data[0]) : null;
      return outcome ? { ok: true, data: outcome } : unexpected();
    },

    async withdrawJoinRequest(requestId) {
      const { data, error } = await client.rpc('withdraw_join_request', {
        p_request_id: requestId,
      });
      if (error) return fail(error);
      return isJoinRequestStatus(data) ? { ok: true, data } : unexpected();
    },

    async respondToJoinRequest(requestId, accept) {
      const { data, error } = await client.rpc('respond_to_join_request', {
        p_request_id: requestId,
        p_accept: accept,
      });
      if (error) return fail(error);
      return isJoinRequestStatus(data) ? { ok: true, data } : unexpected();
    },

    async listRideRequests(rideId) {
      const { data, error } = await client.rpc('list_ride_requests', { p_ride_id: rideId });
      if (error) return fail(error);
      if (!Array.isArray(data)) return unexpected();
      const requests: RideRequest[] = [];
      for (const row of data) {
        const request = parseRideRequest(row);
        if (!request) return unexpected();
        requests.push(request);
      }
      return { ok: true, data: requests };
    },

    async getMyJoinRequest(rideId) {
      const { data, error } = await client.rpc('get_my_join_request', { p_ride_id: rideId });
      if (error) return fail(error);
      if (!Array.isArray(data) || data.length > 1) return unexpected();
      if (data.length === 0) return { ok: true, data: null };
      const request = parseMyJoinRequest(data[0]);
      return request ? { ok: true, data: request } : unexpected();
    },

    async startRide(rideId) {
      const { data, error } = await client.rpc('start_ride_with_meter', { p_ride_id: rideId });
      if (error) return fail(error);
      return data === 'in_progress' ? { ok: true, data } : unexpected();
    },

    async leaveRide(rideId) {
      const { data, error } = await client.rpc('leave_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      return isRideMemberStatus(data) ? { ok: true, data } : unexpected();
    },

    async removeRideMember(memberId) {
      const { data, error } = await client.rpc('remove_ride_member', { p_member_id: memberId });
      if (error) return fail(error);
      return data === 'removed' ? { ok: true, data } : unexpected();
    },

    async cancelRide(rideId) {
      const { data, error } = await client.rpc('cancel_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      return data === 'cancelled' ? { ok: true, data } : unexpected();
    },

    async listRideMembers(rideId) {
      const { data, error } = await client.rpc('list_ride_members', { p_ride_id: rideId });
      if (error) return fail(error);
      if (!Array.isArray(data)) return unexpected();
      const members: LobbyMember[] = [];
      for (const row of data) {
        const member = parseLobbyMember(row);
        if (!member) return unexpected();
        members.push(member);
      }
      return { ok: true, data: members };
    },

    async getMyRideMembership(rideId) {
      const { data, error } = await client.rpc('get_my_ride_membership', { p_ride_id: rideId });
      if (error) return fail(error);
      if (!Array.isArray(data) || data.length > 1) return unexpected();
      if (data.length === 0) return { ok: true, data: null };
      const membership = parseMyRideMembership(data[0]);
      return membership ? { ok: true, data: membership } : unexpected();
    },

    async previewRideFare(rideId, farePaise) {
      const { data, error } = await client.rpc('preview_ride_fare', {
        p_ride_id: rideId,
        p_fare_paise: farePaise,
      });
      if (error) return fail(error);
      const split = parseFareSplit(data);
      return split && !split.finalized && split.farePaise === farePaise
        ? { ok: true, data: split }
        : unexpected();
    },

    async finalizeRideFare(rideId, farePaise) {
      const { data, error } = await client.rpc('finalize_ride_fare', {
        p_ride_id: rideId,
        p_fare_paise: farePaise,
      });
      if (error) return fail(error);
      return data === 'finalized' || data === 'already_finalized'
        ? { ok: true, data }
        : unexpected();
    },

    async getMyPayment(rideId) {
      const { data, error } = await client.rpc('get_my_payment', { p_ride_id: rideId });
      if (error) return fail(error);
      if (!Array.isArray(data) || data.length > 1) return unexpected();
      if (data.length === 0) return { ok: true, data: null };
      const payment = parseMyPayment(data[0]);
      return payment ? { ok: true, data: payment } : unexpected();
    },

    async startUpiPayment(rideId) {
      const { data, error } = await client.rpc('start_upi_payment', { p_ride_id: rideId });
      if (error) return fail(error);
      const handoff = Array.isArray(data) && data.length === 1 ? parseUpiHandoff(data[0]) : null;
      // A missing or malformed payee is never copied.
      return handoff
        ? { ok: true, data: handoff }
        : { ok: false, error: toRideError({ code: 'VRP03', message: '' }) };
    },

    async reportPayment(rideId, method) {
      const { data, error } = await client.rpc('report_payment', {
        p_ride_id: rideId,
        p_method: method,
      });
      if (error) return fail(error);
      return isPaymentStatus(data) ? { ok: true, data } : unexpected();
    },

    async cancelPayment(rideId) {
      const { data, error } = await client.rpc('cancel_payment', { p_ride_id: rideId });
      if (error) return fail(error);
      return isPaymentStatus(data) ? { ok: true, data } : unexpected();
    },

    async confirmPayment(paymentId) {
      const { data, error } = await client.rpc('confirm_payment', { p_payment_id: paymentId });
      if (error) return fail(error);
      return isPaymentStatus(data) ? { ok: true, data } : unexpected();
    },

    async disputePayment(paymentId) {
      const { data, error } = await client.rpc('dispute_payment', { p_payment_id: paymentId });
      if (error) return fail(error);
      return isPaymentStatus(data) ? { ok: true, data } : unexpected();
    },

    async getSettlement(rideId) {
      const { data, error } = await client.rpc('get_settlement', { p_ride_id: rideId });
      if (error) return fail(error);
      const settlement = parseSettlement(data);
      return settlement ? { ok: true, data: settlement } : unexpected();
    },

    async getPaymentQr(rideId) {
      const { data, error } = await client.rpc('get_payment_qr', { p_ride_id: rideId });
      if (error) return fail(error);
      // A malformed payee or amount never becomes a QR.
      const rows = parseRows(data, parsePaymentQr);
      return rows ? { ok: true, data: rows } : unexpected();
    },

    async completeRide(rideId) {
      const { data, error } = await client.rpc('complete_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      return data === 'completed' ? { ok: true, data } : unexpected();
    },

    async listNotifications(cursor) {
      const { data, error } = await client.rpc('list_my_notifications', {
        p_limit: NOTIFICATION_PAGE_SIZE,
        p_before_created_at: cursor?.beforeCreatedAt ?? null,
        p_before_id: cursor?.beforeId ?? null,
      });
      if (error) return fail(error);
      const items = parseRows(data, parseNotification);
      if (!items) return unexpected();
      const last = items[items.length - 1];
      return {
        ok: true,
        data: {
          items,
          nextCursor:
            items.length === NOTIFICATION_PAGE_SIZE && last
              ? { beforeCreatedAt: last.createdAtRaw, beforeId: last.id }
              : null,
        },
      };
    },

    async countUnreadNotifications() {
      const { data, error } = await client.rpc('count_my_unread_notifications');
      if (error) return fail(error);
      return isCount(data) ? { ok: true, data } : unexpected();
    },

    async markNotificationRead(notificationId) {
      const { data, error } = await client.rpc('mark_notification_read', {
        p_notification_id: notificationId,
      });
      if (error) return fail(error);
      const readAt = typeof data === 'string' ? new Date(data) : null;
      return readAt && !Number.isNaN(readAt.getTime()) ? { ok: true, data: readAt } : unexpected();
    },

    async markAllNotificationsRead() {
      const { data, error } = await client.rpc('mark_all_notifications_read');
      if (error) return fail(error);
      return isCount(data) ? { ok: true, data } : unexpected();
    },

    async listMyRides(scope, cursor) {
      const { data, error } = await client.rpc('list_my_rides', {
        p_scope: scope,
        p_limit: HISTORY_PAGE_SIZE,
        p_before_departure: cursor?.beforeDeparture ?? null,
        p_before_id: cursor?.beforeId ?? null,
      });
      if (error) return fail(error);
      const items = parseRows(data, parseHistoryRide);
      if (!items) return unexpected();
      const last = items[items.length - 1];
      return {
        ok: true,
        data: {
          items,
          nextCursor:
            items.length === HISTORY_PAGE_SIZE && last
              ? { beforeDeparture: last.departureRaw, beforeId: last.rideId }
              : null,
        },
      };
    },

    async listPaymentHistory(cursor) {
      const { data, error } = await client.rpc('list_my_ride_payments', {
        p_limit: HISTORY_PAGE_SIZE,
        p_before_departure: cursor?.beforeDeparture ?? null,
        p_before_id: cursor?.beforeId ?? null,
      });
      if (error) return fail(error);
      const items = parseRows(data, parsePaymentHistoryItem);
      if (!items) return unexpected();
      const last = items[items.length - 1];
      return {
        ok: true,
        data: {
          items,
          nextCursor:
            items.length === HISTORY_PAGE_SIZE && last
              ? { beforeDeparture: last.departureRaw, beforeId: last.fareShareId }
              : null,
        },
      };
    },

    async countCompletedRides() {
      const { data, error } = await client.rpc('count_my_completed_rides');
      if (error) return fail(error);
      return isCount(data) ? { ok: true, data } : unexpected();
    },

    async getMeterRide(rideId) {
      const { data, error } = await client.rpc('get_meter_ride', { p_ride_id: rideId });
      if (error) return fail(error);
      const ride = parseMeterRide(data);
      return ride ? { ok: true, data: ride } : unexpected();
    },

    async noteUberOpened(rideId) {
      const { error } = await client.rpc('note_uber_opened', { p_ride_id: rideId });
      return error ? fail(error) : { ok: true, data: null };
    },

    async setFareFlow(rideId, flow) {
      const { data, error } = await client.rpc('set_fare_flow', {
        p_ride_id: rideId,
        p_flow: flow,
      });
      if (error) return fail(error);
      return data === flow ? { ok: true, data: flow } : unexpected();
    },

    async setInAuto(rideId, version, memberId, inAuto) {
      const { error } = await client.rpc('set_in_auto', {
        p_ride_id: rideId,
        p_version: version,
        p_member_id: memberId,
        p_in_auto: inAuto,
      });
      return error ? fail(error) : { ok: true, data: null };
    },

    async recordMeterStop(input) {
      const { data, error } = await client.rpc('record_meter_stop', {
        ...meterAmountArgs(input),
        p_off: input.offIds,
        p_on: input.onIds,
        p_estimated: input.estimated,
      });
      return recorded(data, error);
    },

    async correctMeterStop(rideId, version, amountPaise) {
      const { error } = await client.rpc('correct_meter_stop', {
        p_ride_id: rideId,
        p_version: version,
        p_amount_paise: amountPaise,
      });
      return error ? fail(error) : { ok: true, data: null };
    },

    async proposeCollector(rideId, memberId, agreedInPerson) {
      const { data, error } = await client.rpc('propose_collector', {
        p_ride_id: rideId,
        p_member_id: memberId,
        p_agreed_in_person: agreedInPerson,
      });
      return collectorAnswer(data, error);
    },

    async respondToCollectorRole(rideId, accept) {
      const { data, error } = await client.rpc('respond_to_collector_role', {
        p_ride_id: rideId,
        p_accept: accept,
      });
      return collectorAnswer(data, error);
    },

    async handOverCollector(input) {
      const { data, error } = await client.rpc('hand_over_collector', {
        ...meterAmountArgs(input),
        p_also_off: input.alsoOffIds,
        p_next_member_id: input.nextMemberId,
        p_agreed_in_person: input.agreedInPerson,
      });
      return recorded(data, error);
    },

    async takeOverCollector(input) {
      const { data, error } = await client.rpc('take_over_collector', meterAmountArgs(input));
      return recorded(data, error);
    },

    async finishMeterRide(input) {
      const { data, error } = await client.rpc('finish_meter_ride', {
        p_ride_id: input.rideId,
        p_client_id: input.requestKey,
        p_version: input.version,
        p_fare_paise: input.amountPaise,
      });
      if (error) return fail(error);
      return data === 'awaiting_settlement' || data === 'completed'
        ? { ok: true, data }
        : unexpected();
    },

    async reportMeterDue(dueId, method) {
      const { data, error } = await client.rpc('report_meter_due', {
        p_due_id: dueId,
        p_method: method,
      });
      return dueStatus(data, error);
    },

    async withdrawMeterReport(dueId) {
      const { data, error } = await client.rpc('withdraw_meter_report', { p_due_id: dueId });
      return dueStatus(data, error);
    },

    async confirmMeterDue(dueId) {
      const { data, error } = await client.rpc('confirm_meter_due', { p_due_id: dueId });
      return dueStatus(data, error);
    },

    async disputeMeterDue(dueId) {
      const { data, error } = await client.rpc('dispute_meter_due', { p_due_id: dueId });
      return dueStatus(data, error);
    },

    async startMeterUpiPayment(dueId) {
      const { data, error } = await client.rpc('start_meter_upi_payment', { p_due_id: dueId });
      if (error) return fail(error);
      const handoff = Array.isArray(data) && data.length === 1 ? parseUpiHandoff(data[0]) : null;
      // A missing or malformed payee is never copied.
      return handoff
        ? { ok: true, data: handoff }
        : { ok: false, error: toRideError({ code: 'VRP03', message: '' }) };
    },

    async getMeterQr(rideId) {
      const { data, error } = await client.rpc('get_meter_qr', { p_ride_id: rideId });
      if (error) return fail(error);
      const rows = parseRows(data, parsePaymentQr);
      return rows ? { ok: true, data: rows } : unexpected();
    },

    async getRideFare(rideId) {
      const { data, error } = await client.rpc('get_ride_fare', { p_ride_id: rideId });
      if (error) return fail(error);
      if (Array.isArray(data) && data.length === 0) return { ok: true, data: null };
      const split = parseFareSplit(data);
      return split?.finalized ? { ok: true, data: split } : unexpected();
    },
  };
}
