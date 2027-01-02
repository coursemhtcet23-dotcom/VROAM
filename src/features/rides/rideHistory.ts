import type { RideStatus } from './ridesRepository';
import { isPaymentStatus, type PaymentMethod, type PaymentStatus } from './settlement';

/**
 * Ride and payment history (Task 10, changelog 011), read from the persisted rides, seats,
 * fare shares and payments. Amounts are integer paise from the database, the same values
 * the settlement screens show.
 */

export type HistoryScope = 'active' | 'past';
export type SeatStatus = 'active' | 'cancelled' | 'removed' | 'completed';

export interface HistoryRide {
  rideId: string;
  origin: string;
  destination: string;
  departure: Date;
  departureRaw: string;
  status: RideStatus;
  role: 'creator' | 'rider';
  /** The caller's own latest seat; 'cancelled' means they left. */
  seatStatus: SeatStatus;
  creatorName: string;
  seatsLimit: number;
  filledSeats: number;
  farePaise: number | null;
  mySharePaise: number | null;
  /** Riders only, once the fare is entered. */
  paymentStatus: PaymentStatus | null;
  /** Creator only, once the fare is entered: every rider share, and the confirmed part. */
  owedPaise: number | null;
  collectedPaise: number | null;
}

export interface HistoryCursor {
  beforeDeparture: string;
  beforeId: string;
}

export interface HistoryPage<T> {
  items: T[];
  nextCursor: HistoryCursor | null;
}

export interface PaymentHistoryItem {
  /** 'meter': an amount on an auto paid for as people get off; its id is the due's. */
  source: 'fare' | 'meter';
  fareShareId: string;
  rideId: string;
  origin: string;
  destination: string;
  departure: Date;
  departureRaw: string;
  rideStatus: RideStatus;
  direction: 'you_owe' | 'owed_to_you';
  counterpartyName: string;
  amountPaise: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
}

export const HISTORY_PAGE_SIZE = 20;

const rideStatuses: readonly string[] = [
  'open',
  'locked',
  'in_progress',
  'awaiting_settlement',
  'completed',
  'cancelled',
];
const seatStatuses: readonly string[] = ['active', 'cancelled', 'removed', 'completed'];

const isRideStatus = (value: unknown): value is RideStatus =>
  typeof value === 'string' && rideStatuses.includes(value);
const isSeatStatus = (value: unknown): value is SeatStatus =>
  typeof value === 'string' && seatStatuses.includes(value);
const asRecord = (row: unknown): Record<string, unknown> | null =>
  typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
/** bigint columns arrive as strings or numbers; null stays null, anything invalid is undefined. */
const toPaise = (value: unknown): number | null | undefined => {
  if (value === null) return null;
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
};
const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Validates one list_my_rides row. Exported for tests. */
export function parseHistoryRide(row: unknown): HistoryRide | null {
  const r = asRecord(row);
  if (!r) return null;
  const departure = toDate(r.departure_time);
  const fare = toPaise(r.fare_paise);
  const share = toPaise(r.my_share_paise);
  const owed = toPaise(r.owed_paise);
  const collected = toPaise(r.collected_paise);
  const role = r.role === 'creator' || r.role === 'rider' ? r.role : null;
  if (
    typeof r.ride_id !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    !departure ||
    typeof r.departure_time !== 'string' ||
    !isRideStatus(r.ride_status) ||
    !role ||
    !isSeatStatus(r.seat_status) ||
    typeof r.creator_name !== 'string' ||
    typeof r.seats_limit !== 'number' ||
    typeof r.filled_seats !== 'number' ||
    fare === undefined ||
    share === undefined ||
    owed === undefined ||
    collected === undefined ||
    (r.payment_status !== null && !isPaymentStatus(r.payment_status)) ||
    // Amounts must reconcile: a share and what is owed fit in the fare, collected in owed.
    (share !== null && (fare === null || share > fare)) ||
    (owed !== null && (fare === null || owed > fare)) ||
    (collected !== null && (owed === null || collected > owed)) ||
    (role === 'rider' && owed !== null) ||
    (role === 'creator' && r.payment_status !== null)
  ) {
    return null;
  }
  return {
    rideId: r.ride_id,
    origin: r.origin,
    destination: r.destination,
    departure,
    departureRaw: r.departure_time,
    status: r.ride_status,
    role,
    seatStatus: r.seat_status,
    creatorName: r.creator_name,
    seatsLimit: r.seats_limit,
    filledSeats: r.filled_seats,
    farePaise: fare,
    mySharePaise: share,
    paymentStatus: isPaymentStatus(r.payment_status) ? r.payment_status : null,
    owedPaise: owed,
    collectedPaise: collected,
  };
}

/** Validates one list_my_ride_payments row. Exported for tests. */
export function parsePaymentHistoryItem(row: unknown): PaymentHistoryItem | null {
  const r = asRecord(row);
  if (!r) return null;
  const departure = toDate(r.departure_time);
  const amount = toPaise(r.amount_paise);
  if (
    typeof r.fare_share_id !== 'string' ||
    typeof r.ride_id !== 'string' ||
    typeof r.origin !== 'string' ||
    typeof r.destination !== 'string' ||
    !departure ||
    typeof r.departure_time !== 'string' ||
    !isRideStatus(r.ride_status) ||
    (r.direction !== 'you_owe' && r.direction !== 'owed_to_you') ||
    typeof r.counterparty_name !== 'string' ||
    amount === null ||
    amount === undefined ||
    !isPaymentStatus(r.status) ||
    (r.method !== null && r.method !== 'upi' && r.method !== 'cash') ||
    (r.source !== 'fare' && r.source !== 'meter')
  ) {
    return null;
  }
  return {
    source: r.source,
    fareShareId: r.fare_share_id,
    rideId: r.ride_id,
    origin: r.origin,
    destination: r.destination,
    departure,
    departureRaw: r.departure_time,
    rideStatus: r.ride_status,
    direction: r.direction,
    counterpartyName: r.counterparty_name,
    amountPaise: amount,
    status: r.status,
    method: r.method === 'upi' || r.method === 'cash' ? r.method : null,
  };
}

/** Status pill copy for a history row, from the caller's point of view. */
export function historyStatus(ride: HistoryRide): {
  label: string;
  tone: 'brand' | 'success' | 'danger';
} {
  if (ride.role === 'rider' && ride.seatStatus === 'cancelled')
    return { label: 'You left', tone: 'danger' };
  if (ride.role === 'rider' && ride.seatStatus === 'removed')
    return { label: 'Removed', tone: 'danger' };
  switch (ride.status) {
    case 'open':
      return { label: 'Open', tone: 'brand' };
    case 'locked':
      return { label: 'Full', tone: 'brand' };
    case 'in_progress':
      return { label: 'Ride started', tone: 'brand' };
    case 'awaiting_settlement':
      return { label: 'Settling up', tone: 'brand' };
    case 'completed':
      return { label: 'Completed', tone: 'success' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'danger' };
  }
}

export type HistoryScreen = 'RideDetail' | 'JoinRequest' | 'RidePayment' | 'Settlement';

/**
 * Where a history row leads: the creator's payment status once a fare is entered, a rider's
 * own payment once they owe a share, the seat outcome for a rider who left, was removed or
 * whose ride was cancelled, and otherwise the ride itself.
 */
export function historyTarget(ride: HistoryRide): HistoryScreen {
  const settling = ride.status === 'awaiting_settlement' || ride.status === 'completed';
  if (ride.role === 'creator')
    return settling && ride.farePaise !== null ? 'Settlement' : 'RideDetail';
  if (
    ride.seatStatus === 'cancelled' ||
    ride.seatStatus === 'removed' ||
    ride.status === 'cancelled'
  ) {
    return 'JoinRequest';
  }
  return settling && ride.mySharePaise !== null ? 'RidePayment' : 'RideDetail';
}
