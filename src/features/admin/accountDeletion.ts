import type { AccountStatus } from './admin';

/** Account deletion requests (VROAM-14, changelog 014). */
export type DeletionStatus = 'requested' | 'cancelled' | 'completed';

/** What a user must finish before their account can be deleted (account_deletion_blockers). */
export type DeletionBlocker = 'ride_creator' | 'ride_rider' | 'payment_payer' | 'payment_receiver';

export interface MyAccountDeletion {
  /** The latest request's status, or null if the user never asked. */
  status: DeletionStatus | null;
  requestedAt: Date | null;
  blockers: DeletionBlocker[];
  /** Staff accounts must have their role removed by the operator first. */
  isStaff: boolean;
}

export interface DeletionRequest {
  requestId: string;
  userId: string;
  displayName: string;
  profilePhotoUrl: string | null;
  accountStatus: AccountStatus;
  requestedAt: Date;
  /** The raw timestamp, used as the keyset cursor. */
  requestedAtRaw: string;
  blockers: DeletionBlocker[];
  isStaff: boolean;
}

export interface DeletionRequestCursor {
  afterRequestedAt: string;
  afterId: string;
}

const deletionStatuses: readonly DeletionStatus[] = ['requested', 'cancelled', 'completed'];
const deletionBlockers: readonly DeletionBlocker[] = [
  'ride_creator',
  'ride_rider',
  'payment_payer',
  'payment_receiver',
];
const accountStatuses: readonly AccountStatus[] = ['active', 'suspended', 'blocked'];

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);
const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** A text[] of blocker codes; unknown codes make the whole value invalid. */
function toBlockers(value: unknown): DeletionBlocker[] | null {
  if (!Array.isArray(value)) return null;
  const blockers: DeletionBlocker[] = [];
  for (const item of value) {
    if (!isOneOf(deletionBlockers, item)) return null;
    blockers.push(item);
  }
  return blockers;
}

/** The comma-separated HINT of a VRD02 refusal; unknown codes are ignored. */
export function parseBlockerHint(hint: string | null | undefined): DeletionBlocker[] {
  if (!hint) return [];
  return hint
    .split(',')
    .map((code) => code.trim())
    .filter((code): code is DeletionBlocker => isOneOf(deletionBlockers, code));
}

/** Validates the get_my_account_deletion row. Exported for tests. */
export function parseMyAccountDeletion(row: unknown): MyAccountDeletion | null {
  const r = asRecord(row);
  if (!r) return null;
  const blockers = toBlockers(r.blockers);
  const status =
    r.status === null ? null : isOneOf(deletionStatuses, r.status) ? r.status : undefined;
  const requestedAt = r.requested_at === null ? null : toDate(r.requested_at);
  if (
    !blockers ||
    status === undefined ||
    typeof r.is_staff !== 'boolean' ||
    (r.requested_at !== null && !requestedAt) ||
    (status === null) !== (requestedAt === null)
  ) {
    return null;
  }
  return { status, requestedAt, blockers, isStaff: r.is_staff };
}

/** Validates one admin_list_deletion_requests row. Exported for tests. */
export function parseDeletionRequest(row: unknown): DeletionRequest | null {
  const r = asRecord(row);
  if (!r) return null;
  const requestedAt = toDate(r.requested_at);
  const blockers = toBlockers(r.blockers);
  if (
    typeof r.request_id !== 'string' ||
    typeof r.user_id !== 'string' ||
    typeof r.display_name !== 'string' ||
    !(r.profile_photo_url === null || typeof r.profile_photo_url === 'string') ||
    !isOneOf(accountStatuses, r.account_status) ||
    !requestedAt ||
    typeof r.requested_at !== 'string' ||
    !blockers ||
    typeof r.is_staff !== 'boolean'
  ) {
    return null;
  }
  return {
    requestId: r.request_id,
    userId: r.user_id,
    displayName: r.display_name,
    profilePhotoUrl: r.profile_photo_url?.trim() ? r.profile_photo_url : null,
    accountStatus: r.account_status,
    requestedAt,
    requestedAtRaw: r.requested_at,
    blockers,
    isStaff: r.is_staff,
  };
}

/** Days within which an admin processes a request; also stated on the public deletion page. */
export const DELETION_PROCESSING_DAYS = 30;

/** What the user must do first, in their words. */
export const blockerCopy: Record<DeletionBlocker, string> = {
  ride_creator:
    'Finish the rides you created: cancel them before they start, or end them once every payment is confirmed.',
  ride_rider:
    'Leave the rides you’ve joined before they start, or wait until the creator enters the fare.',
  payment_payer: 'Pay the shares you owe and ask the ride creator to confirm them.',
  payment_receiver: 'Confirm the payments riders have made to you.',
};

/** The same, as an admin sees it about the user. */
export const adminBlockerCopy: Record<DeletionBlocker, string> = {
  ride_creator: 'Has a ride they created that hasn’t ended',
  ride_rider: 'Has a seat on a ride that hasn’t finished',
  payment_payer: 'Owes a share that isn’t confirmed',
  payment_receiver: 'Is owed a share they haven’t confirmed',
};

export const deletedItems: readonly string[] = [
  'Your name (shown as “Deleted user”) and profile photo',
  'Your phone number and UPI ID',
  'Your notifications, pending seat requests and community memberships',
];

export const keptItems: readonly string[] = [
  'Rides you took part in, their fares and payment records, so other riders’ history stays correct. They show “Deleted user” instead of your name.',
  'A record that your account was deleted, and by which admin',
];
