/**
 * In-app notifications (Task 10, changelog 011). Rows are written by the database in the
 * same transaction as the change they describe; the app only reads the signed-in user's own
 * rows and marks them read. Messages never contain phone numbers or UPI IDs.
 */

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  /** The ride to open, or null when the linked row no longer exists. */
  rideId: string | null;
  readAt: Date | null;
  createdAt: Date;
  /** created_at exactly as the database sent it, for the keyset cursor (no precision loss). */
  createdAtRaw: string;
}

export interface NotificationCursor {
  beforeCreatedAt: string;
  beforeId: string;
}

export interface NotificationPage {
  items: AppNotification[];
  nextCursor: NotificationCursor | null;
}

export const NOTIFICATION_PAGE_SIZE = 20;

const asRecord = (row: unknown): Record<string, unknown> | null =>
  typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Validates one list_my_notifications row. Exported for tests. */
export function parseNotification(row: unknown): AppNotification | null {
  const r = asRecord(row);
  if (!r) return null;
  const createdAt = toDate(r.created_at);
  const readAt = r.read_at === null ? null : toDate(r.read_at);
  if (
    typeof r.id !== 'string' ||
    typeof r.type !== 'string' ||
    typeof r.title !== 'string' ||
    typeof r.message !== 'string' ||
    (r.ride_id !== null && typeof r.ride_id !== 'string') ||
    !createdAt ||
    typeof r.created_at !== 'string' ||
    (r.read_at !== null && !readAt)
  ) {
    return null;
  }
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    message: r.message,
    rideId: typeof r.ride_id === 'string' ? r.ride_id : null,
    readAt,
    createdAt,
    createdAtRaw: r.created_at,
  };
}

/** Screens a notification can open; every one takes the ride id. */
export type NotificationScreen =
  | 'RideRequests'
  | 'JoinRequest'
  | 'RideDetail'
  | 'RideLobby'
  | 'FareSplit'
  | 'RidePayment'
  | 'Settlement'
  | 'MeterRide';

const targets: Record<string, NotificationScreen> = {
  join_request_received: 'RideRequests',
  join_request_withdrawn: 'RideRequests',
  join_request_accepted: 'JoinRequest',
  join_request_rejected: 'JoinRequest',
  join_request_closed: 'JoinRequest',
  ride_member_removed: 'JoinRequest',
  ride_cancelled: 'JoinRequest',
  ride_member_left: 'RideLobby',
  ride_started: 'RideDetail',
  ride_completed: 'RideDetail',
  fare_finalized: 'FareSplit',
  payment_due: 'RidePayment',
  payment_confirmed: 'RidePayment',
  payment_disputed: 'RidePayment',
  payment_reported: 'Settlement',
  // Pay when you get off (changelog 025): everything is on one screen.
  meter_due: 'MeterRide',
  meter_got_off: 'MeterRide',
  meter_collector: 'MeterRide',
  meter_asked: 'MeterRide',
  meter_answered: 'MeterRide',
  meter_corrected: 'MeterRide',
  meter_reported: 'MeterRide',
  meter_confirmed: 'MeterRide',
  meter_disputed: 'MeterRide',
};

/** Community membership decisions (Task 11, changelog 012) open the communities list. */
const communityTypes: ReadonlySet<string> = new Set(['membership_approved', 'membership_rejected']);

export type NotificationTarget =
  { screen: NotificationScreen; rideId: string } | { screen: 'Communities' };

/**
 * Where a notification leads. The destination screen loads the ride again and applies its
 * own access checks, so a link to a ride the user can no longer see shows that screen's
 * "not available" state rather than stale details. Unknown types open the ride.
 */
export function notificationTarget(
  notification: Pick<AppNotification, 'type' | 'rideId'>,
): NotificationTarget | null {
  if (communityTypes.has(notification.type)) return { screen: 'Communities' };
  if (!notification.rideId) return null;
  return { screen: targets[notification.type] ?? 'RideDetail', rideId: notification.rideId };
}

/** "Just now", "5 min ago", "3 h ago", "Yesterday", then "12 Dec". */
export function formatNotificationTime(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
