import type { StatusTone } from '../../components/StatusPill';
import type { RideStatus } from './ridesRepository';

/**
 * Settlement (Task 09, changelog 010). VROAM holds no money: a rider pays the creator
 * directly by UPI or cash and reports it; only the creator can confirm receipt or dispute.
 * Scanning the creator's payment QR or opening a UPI app never changes a payment by itself. Amounts are integer
 * paise straight from the database; settlement screens show them exactly.
 */

export type PaymentMethod = 'upi' | 'cash';
/** 'unpaid' means no payment row exists for the share yet. */
export type PaymentStatus =
  'unpaid' | 'pending' | 'payer_reported' | 'confirmed' | 'disputed' | 'cancelled';

const paymentStatuses: readonly PaymentStatus[] = [
  'unpaid',
  'pending',
  'payer_reported',
  'confirmed',
  'disputed',
  'cancelled',
];
const rideStatuses: readonly RideStatus[] = [
  'open',
  'locked',
  'in_progress',
  'awaiting_settlement',
  'completed',
  'cancelled',
];

export const isPaymentStatus = (value: unknown): value is PaymentStatus =>
  typeof value === 'string' && (paymentStatuses as readonly string[]).includes(value);
const isRideStatus = (value: unknown): value is RideStatus =>
  typeof value === 'string' && (rideStatuses as readonly string[]).includes(value);
const isMethod = (value: unknown): value is PaymentMethod => value === 'upi' || value === 'cash';

/** The signed-in rider's own share and payment (get_my_payment). */
export interface MyPayment {
  fareShareId: string;
  amountPaise: number;
  farePaise: number;
  owedToCreatorPaise: number;
  creatorName: string;
  creatorPhotoUrl: string | null;
  paymentId: string | null;
  status: PaymentStatus;
  method: PaymentMethod | null;
  reportedAt: Date | null;
  confirmedAt: Date | null;
  /** The creator has a UPI ID that passes the format check. Never the ID itself. */
  payeeUpiAvailable: boolean;
  rideStatus: RideStatus;
}

/** What a UPI app needs to pay someone: payee, exact amount and a note. */
export interface UpiPaymentRequest {
  payeeUpiId: string;
  payeeName: string;
  /** Exact amount with two decimals, e.g. "268.05". */
  amount: string;
  note: string;
}

/** The creator's UPI ID for the rider's copy-and-pay; returned only to the payer. */
export interface UpiHandoff extends UpiPaymentRequest {
  paymentId: string;
}

/**
 * One rider's payment QR (get_payment_qr): the creator's own UPI ID and that rider's exact
 * amount. Returned only to the creator, for a QR shown on the creator's own screen.
 */
export interface PaymentQr extends UpiPaymentRequest {
  fareShareId: string;
  riderName: string;
}

export interface SettlementPayment {
  fareShareId: string;
  paymentId: string | null;
  riderName: string;
  riderPhotoUrl: string | null;
  amountPaise: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
  reportedAt: Date | null;
  confirmedAt: Date | null;
}

/** The creator's dashboard (get_settlement); totals are computed by the database. */
export interface Settlement {
  rideStatus: RideStatus;
  fareEntered: boolean;
  farePaise: number;
  creatorSharePaise: number;
  owedPaise: number;
  reportedPaise: number;
  collectedPaise: number;
  disputedPaise: number;
  remainingPaise: number;
  canComplete: boolean;
  payments: SettlementPayment[];
}

const toInteger = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const toDate = (value: unknown): Date | null | undefined => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};
const asRecord = (row: unknown): Record<string, unknown> | null =>
  typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;

/** Validates one get_my_payment row. Exported for tests. */
export function parseMyPayment(row: unknown): MyPayment | null {
  const r = asRecord(row);
  if (!r) return null;
  const amount = toInteger(r.amount_paise);
  const fare = toInteger(r.fare_paise);
  const owed = toInteger(r.owed_to_creator_paise);
  const reportedAt = toDate(r.reported_at);
  const confirmedAt = toDate(r.confirmed_at);
  if (
    typeof r.fare_share_id !== 'string' ||
    amount === null ||
    fare === null ||
    owed === null ||
    amount > owed ||
    owed > fare ||
    typeof r.creator_name !== 'string' ||
    (r.payment_id !== null && typeof r.payment_id !== 'string') ||
    !isPaymentStatus(r.status) ||
    (r.method !== null && !isMethod(r.method)) ||
    reportedAt === undefined ||
    confirmedAt === undefined ||
    typeof r.payee_upi_available !== 'boolean' ||
    !isRideStatus(r.ride_status) ||
    // A payment row exists exactly when the status isn't 'unpaid'.
    (r.status === 'unpaid') !== (r.payment_id === null)
  ) {
    return null;
  }
  return {
    fareShareId: r.fare_share_id,
    amountPaise: amount,
    farePaise: fare,
    owedToCreatorPaise: owed,
    creatorName: r.creator_name,
    creatorPhotoUrl: typeof r.creator_photo_url === 'string' ? r.creator_photo_url : null,
    paymentId: typeof r.payment_id === 'string' ? r.payment_id : null,
    status: r.status,
    method: isMethod(r.method) ? r.method : null,
    reportedAt,
    confirmedAt,
    payeeUpiAvailable: r.payee_upi_available,
    rideStatus: r.ride_status,
  };
}

/** UPI IDs that pass docs/UPI_VALIDATION.md's basic shape check (format only). */
const UPI_SHAPE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]+$/;
const AMOUNT_SHAPE = /^\d{1,8}\.\d{2}$/;

/** Reads payee, amount and note; a malformed payee or amount is refused. */
function parseUpiPaymentRequest(r: Record<string, unknown>): UpiPaymentRequest | null {
  if (
    typeof r.payee_upi_id !== 'string' ||
    !UPI_SHAPE.test(r.payee_upi_id) ||
    typeof r.payee_name !== 'string' ||
    typeof r.amount !== 'string' ||
    !AMOUNT_SHAPE.test(r.amount) ||
    r.amount === '0.00' ||
    typeof r.note !== 'string'
  ) {
    return null;
  }
  return { payeeUpiId: r.payee_upi_id, payeeName: r.payee_name, amount: r.amount, note: r.note };
}

/** Validates a start_upi_payment row; a malformed payee or amount is never copied. */
export function parseUpiHandoff(row: unknown): UpiHandoff | null {
  const r = asRecord(row);
  if (!r || typeof r.payment_id !== 'string') return null;
  const request = parseUpiPaymentRequest(r);
  return request ? { paymentId: r.payment_id, ...request } : null;
}

/** Validates one get_payment_qr row; a malformed payee or amount never becomes a QR. */
export function parsePaymentQr(row: unknown): PaymentQr | null {
  const r = asRecord(row);
  if (!r || typeof r.fare_share_id !== 'string' || typeof r.rider_name !== 'string') return null;
  const request = parseUpiPaymentRequest(r);
  return request ? { fareShareId: r.fare_share_id, riderName: r.rider_name, ...request } : null;
}

/**
 * The standard UPI payment text (`upi://pay`) shown as the creator's payment QR: payee
 * address, payee name, exact amount in INR and a note. The rider's UPI app reads it when they
 * scan, and shows the payee and amount before they pay. Values are percent-encoded, except
 * the `@` of the UPI ID, which a URL query allows and UPI QR codes write as is.
 * Never log this text; it carries the creator's private UPI ID.
 */
export function upiPaymentUrl(request: UpiPaymentRequest): string {
  const params = [
    ['pa', request.payeeUpiId],
    ['pn', request.payeeName],
    ['am', request.amount],
    ['cu', 'INR'],
    ['tn', request.note],
  ]
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? '').replace(/%40/g, '@')}`)
    .join('&');
  return `upi://pay?${params}`;
}

function parseSettlementPayment(row: unknown): SettlementPayment | null {
  const r = asRecord(row);
  if (!r) return null;
  const amount = toInteger(r.amount_paise);
  const reportedAt = toDate(r.reported_at);
  const confirmedAt = toDate(r.confirmed_at);
  if (
    typeof r.fare_share_id !== 'string' ||
    (r.payment_id !== null && typeof r.payment_id !== 'string') ||
    typeof r.rider_name !== 'string' ||
    amount === null ||
    !isPaymentStatus(r.status) ||
    (r.status === 'unpaid') !== (r.payment_id === null) ||
    (r.method !== null && !isMethod(r.method)) ||
    reportedAt === undefined ||
    confirmedAt === undefined
  ) {
    return null;
  }
  return {
    fareShareId: r.fare_share_id,
    paymentId: typeof r.payment_id === 'string' ? r.payment_id : null,
    riderName: r.rider_name,
    riderPhotoUrl: typeof r.rider_photo_url === 'string' ? r.rider_photo_url : null,
    amountPaise: amount,
    status: r.status,
    method: isMethod(r.method) ? r.method : null,
    reportedAt,
    confirmedAt,
  };
}

/**
 * Validates get_settlement and checks its totals against the rows, so the dashboard never
 * shows figures that don't reconcile: owed is every rider share, collected only confirmed
 * shares, remaining everything not confirmed, and creator share + owed = fare.
 * Exported for tests.
 */
export function parseSettlement(value: unknown): Settlement | null {
  const r = asRecord(value);
  if (!r || !Array.isArray(r.payments)) return null;
  const payments: SettlementPayment[] = [];
  for (const row of r.payments) {
    const payment = parseSettlementPayment(row);
    if (!payment) return null;
    payments.push(payment);
  }
  const fare = toInteger(r.fare_paise);
  const creator = toInteger(r.creator_share_paise);
  const owed = toInteger(r.owed_paise);
  const reported = toInteger(r.reported_paise);
  const collected = toInteger(r.collected_paise);
  const disputed = toInteger(r.disputed_paise);
  const remaining = toInteger(r.remaining_paise);
  if (
    !isRideStatus(r.ride_status) ||
    typeof r.fare_entered !== 'boolean' ||
    typeof r.can_complete !== 'boolean' ||
    fare === null ||
    creator === null ||
    owed === null ||
    reported === null ||
    collected === null ||
    disputed === null ||
    remaining === null
  ) {
    return null;
  }
  const sum = (filter: (p: SettlementPayment) => boolean) =>
    payments.filter(filter).reduce((total, p) => total + p.amountPaise, 0);
  const reconciles =
    owed === sum(() => true) &&
    collected === sum((p) => p.status === 'confirmed') &&
    reported === sum((p) => p.status === 'payer_reported') &&
    disputed === sum((p) => p.status === 'disputed') &&
    remaining === owed - collected &&
    (!r.fare_entered || creator + owed === fare) &&
    (!r.can_complete || remaining === 0);
  if (!reconciles) return null;
  return {
    rideStatus: r.ride_status,
    fareEntered: r.fare_entered,
    farePaise: fare,
    creatorSharePaise: creator,
    owedPaise: owed,
    reportedPaise: reported,
    collectedPaise: collected,
    disputedPaise: disputed,
    remainingPaise: remaining,
    canComplete: r.can_complete,
    payments,
  };
}

/** Status label and tone used on rider and creator screens. */
export const paymentStatusCopy: Record<PaymentStatus, { label: string; tone: StatusTone }> = {
  unpaid: { label: 'Not paid', tone: 'danger' },
  pending: { label: 'Not paid', tone: 'danger' },
  cancelled: { label: 'Not paid', tone: 'danger' },
  payer_reported: { label: 'Reported paid', tone: 'brand' },
  confirmed: { label: 'Confirmed by creator', tone: 'success' },
  disputed: { label: 'Disputed', tone: 'danger' },
};

/** The same on an auto paid for as people get off, where the creator may not be the one paid. */
export const dueStatusCopy: typeof paymentStatusCopy = {
  ...paymentStatusCopy,
  confirmed: { label: 'Received', tone: 'success' },
  disputed: { label: 'Not received', tone: 'danger' },
};

/** The rider still has to pay (and report) their share. */
export const needsPayment = (status: PaymentStatus) =>
  status === 'unpaid' || status === 'pending' || status === 'cancelled' || status === 'disputed';

export const methodLabel = (method: PaymentMethod) => (method === 'upi' ? 'UPI' : 'cash');
