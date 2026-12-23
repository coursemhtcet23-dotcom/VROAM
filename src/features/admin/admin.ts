/**
 * Admin and community operations (Task 11, changelog 012). Every value here comes from the
 * admin database functions, which check the caller's staff role themselves; hiding a screen
 * is never the authorization. Admin rows carry display names and photos only, never phone
 * numbers, UPI IDs or email addresses.
 */
import type { StatusTone } from '../../components/StatusPill';
import { communityTypeLabel } from '../communities/communityCopy';
import type { CommunityAccessType, CommunityType } from '../communities/communitiesRepository';

export type AccountStatus = 'active' | 'suspended' | 'blocked';
export type StaffRole = 'admin' | 'moderator';
export type CommunityStatus = 'active' | 'archived';
export type ReportStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';

export interface AccountAccess {
  accountStatus: AccountStatus;
  /** Null for ordinary users, and for staff whose own account is restricted. */
  staffRole: StaffRole | null;
}

export interface MembershipRequest {
  membershipId: string;
  communityId: string;
  communityName: string;
  userId: string;
  displayName: string;
  profilePhotoUrl: string | null;
  accountStatus: AccountStatus;
  requestedAt: Date;
  /** requested_at exactly as sent, for the keyset cursor. */
  requestedAtRaw: string;
}

export interface MembershipRequestCursor {
  afterRequestedAt: string;
  afterId: string;
}

export interface AdminCommunity {
  id: string;
  name: string;
  type: CommunityType;
  description: string | null;
  accessType: CommunityAccessType;
  status: CommunityStatus;
  activeMemberCount: number;
  pendingRequestCount: number;
}

export interface NameCursor {
  afterName: string;
  afterId: string;
}

export interface AdminUser {
  userId: string;
  displayName: string;
  profilePhotoUrl: string | null;
  accountStatus: AccountStatus;
  staffRole: StaffRole | null;
  createdAt: Date;
}

export interface AdminReport {
  reportId: string;
  reporterName: string;
  reportedUserName: string;
  reportedUserStatus: AccountStatus;
  /** "Origin → Destination" of the ride the report is about, if any. */
  rideOrigin: string | null;
  rideDestination: string | null;
  reason: string;
  description: string | null;
  status: ReportStatus;
  createdAt: Date;
  createdAtRaw: string;
  resolvedAt: Date | null;
}

export interface AdminAction {
  actionId: string;
  adminName: string;
  actionType: string;
  targetType: string;
  /** Name of the community, user, member or report, or null if it can't be resolved. */
  targetLabel: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  createdAtRaw: string;
}

export interface BeforeCursor {
  beforeCreatedAt: string;
  beforeId: string;
}

export interface CommunityInput {
  name: string;
  type: CommunityType;
  description: string;
  accessType: CommunityAccessType;
}

export const ADMIN_PAGE_SIZE = 20;
/** Same limits as the database (validate_community_fields, require_admin_reason). */
export const COMMUNITY_NAME_MAX = 80;
export const COMMUNITY_DESCRIPTION_MAX = 500;
export const REASON_MAX = 500;

export const communityTypes: readonly CommunityType[] = [
  'college',
  'batch',
  'locality',
  'transit',
  'airport',
  'activity',
  'company',
  'other',
];
const accountStatuses: readonly AccountStatus[] = ['active', 'suspended', 'blocked'];
const reportStatuses: readonly ReportStatus[] = ['open', 'reviewing', 'resolved', 'dismissed'];

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);
const asRecord = (row: unknown): Record<string, unknown> | null =>
  typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';
/** bigint counts arrive as numbers or numeric strings. */
const toCount = (value: unknown): number | null => {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const toStaffRole = (value: unknown): StaffRole | null | undefined =>
  value === null ? null : value === 'admin' || value === 'moderator' ? value : undefined;

/** Validates the get_my_account_access row. Exported for tests. */
export function parseAccountAccess(row: unknown): AccountAccess | null {
  const r = asRecord(row);
  if (!r || !isOneOf(accountStatuses, r.account_status)) return null;
  const staffRole = toStaffRole(r.staff_role);
  return staffRole === undefined ? null : { accountStatus: r.account_status, staffRole };
}

/** Validates one admin_list_membership_requests row. Exported for tests. */
export function parseMembershipRequest(row: unknown): MembershipRequest | null {
  const r = asRecord(row);
  if (!r) return null;
  const requestedAt = toDate(r.requested_at);
  if (
    typeof r.membership_id !== 'string' ||
    typeof r.community_id !== 'string' ||
    typeof r.community_name !== 'string' ||
    typeof r.user_id !== 'string' ||
    typeof r.display_name !== 'string' ||
    !isNullableString(r.profile_photo_url) ||
    !isOneOf(accountStatuses, r.account_status) ||
    !requestedAt ||
    typeof r.requested_at !== 'string'
  ) {
    return null;
  }
  return {
    membershipId: r.membership_id,
    communityId: r.community_id,
    communityName: r.community_name,
    userId: r.user_id,
    displayName: r.display_name,
    profilePhotoUrl: optionalText(r.profile_photo_url),
    accountStatus: r.account_status,
    requestedAt,
    requestedAtRaw: r.requested_at,
  };
}

/** Validates one admin_list_communities row. Exported for tests. */
export function parseAdminCommunity(row: unknown): AdminCommunity | null {
  const r = asRecord(row);
  if (!r) return null;
  const active = toCount(r.active_member_count);
  const pending = toCount(r.pending_request_count);
  if (
    typeof r.id !== 'string' ||
    typeof r.name !== 'string' ||
    !isOneOf(communityTypes, r.type) ||
    !isNullableString(r.description) ||
    (r.access_type !== 'open' && r.access_type !== 'restricted') ||
    (r.status !== 'active' && r.status !== 'archived') ||
    active === null ||
    pending === null
  ) {
    return null;
  }
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    description: optionalText(r.description),
    accessType: r.access_type,
    status: r.status,
    activeMemberCount: active,
    pendingRequestCount: pending,
  };
}

/** Validates one admin_list_users row. Exported for tests. */
export function parseAdminUser(row: unknown): AdminUser | null {
  const r = asRecord(row);
  if (!r) return null;
  const createdAt = toDate(r.created_at);
  const staffRole = toStaffRole(r.staff_role);
  if (
    typeof r.user_id !== 'string' ||
    typeof r.display_name !== 'string' ||
    !isNullableString(r.profile_photo_url) ||
    !isOneOf(accountStatuses, r.account_status) ||
    staffRole === undefined ||
    !createdAt
  ) {
    return null;
  }
  return {
    userId: r.user_id,
    displayName: r.display_name,
    profilePhotoUrl: optionalText(r.profile_photo_url),
    accountStatus: r.account_status,
    staffRole,
    createdAt,
  };
}

/**
 * One message around a reported ride chat message (VROAM-21), as staff see it: hidden
 * messages keep their text for staff; a deleted account's cleared text is null.
 */
export interface ReportChatMessage {
  messageId: string;
  seq: number;
  kind: 'text' | 'joined' | 'left' | 'removed';
  senderName: string;
  body: string | null;
  createdAt: Date;
  /** The message the report is about. */
  isReported: boolean;
  hidden: boolean;
}

const chatKinds = ['text', 'joined', 'left', 'removed'] as const;

/** Validates one admin_get_report_chat_context row. Exported for tests. */
export function parseReportChatMessage(row: unknown): ReportChatMessage | null {
  const r = asRecord(row);
  if (!r) return null;
  const createdAt = toDate(r.created_at);
  const seq = typeof r.seq === 'string' ? Number(r.seq) : r.seq;
  if (
    typeof r.message_id !== 'string' ||
    typeof seq !== 'number' ||
    !Number.isSafeInteger(seq) ||
    !isOneOf(chatKinds, r.kind) ||
    typeof r.sender_name !== 'string' ||
    !isNullableString(r.body) ||
    !createdAt ||
    typeof r.is_reported !== 'boolean' ||
    typeof r.hidden !== 'boolean'
  ) {
    return null;
  }
  return {
    messageId: r.message_id,
    seq,
    kind: r.kind,
    senderName: r.sender_name,
    body: r.body,
    createdAt,
    isReported: r.is_reported,
    hidden: r.hidden,
  };
}

/** Validates one admin_list_reports row. Exported for tests. */
export function parseAdminReport(row: unknown): AdminReport | null {
  const r = asRecord(row);
  if (!r) return null;
  const createdAt = toDate(r.created_at);
  const resolvedAt = r.resolved_at === null ? null : toDate(r.resolved_at);
  if (
    typeof r.report_id !== 'string' ||
    typeof r.reporter_name !== 'string' ||
    typeof r.reported_user_name !== 'string' ||
    !isOneOf(accountStatuses, r.reported_user_status) ||
    !isNullableString(r.ride_origin) ||
    !isNullableString(r.ride_destination) ||
    typeof r.reason !== 'string' ||
    !isNullableString(r.description) ||
    !isOneOf(reportStatuses, r.status) ||
    !createdAt ||
    typeof r.created_at !== 'string' ||
    (r.resolved_at !== null && !resolvedAt)
  ) {
    return null;
  }
  return {
    reportId: r.report_id,
    reporterName: r.reporter_name,
    reportedUserName: r.reported_user_name,
    reportedUserStatus: r.reported_user_status,
    rideOrigin: r.ride_origin,
    rideDestination: r.ride_destination,
    reason: r.reason,
    description: optionalText(r.description),
    status: r.status,
    createdAt,
    createdAtRaw: r.created_at,
    resolvedAt,
  };
}

/** Validates one admin_list_actions row. Exported for tests. */
export function parseAdminAction(row: unknown): AdminAction | null {
  const r = asRecord(row);
  if (!r) return null;
  const createdAt = toDate(r.created_at);
  const metadata = asRecord(r.metadata);
  if (
    typeof r.action_id !== 'string' ||
    typeof r.admin_name !== 'string' ||
    typeof r.action_type !== 'string' ||
    typeof r.target_type !== 'string' ||
    !isNullableString(r.target_label) ||
    !isNullableString(r.reason) ||
    !metadata ||
    !createdAt ||
    typeof r.created_at !== 'string'
  ) {
    return null;
  }
  return {
    actionId: r.action_id,
    adminName: r.admin_name,
    actionType: r.action_type,
    targetType: r.target_type,
    targetLabel: r.target_label,
    reason: r.reason,
    metadata,
    createdAt,
    createdAtRaw: r.created_at,
  };
}

// ---------------------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------------------

export const accountStatusCopy: Record<AccountStatus, { label: string; tone: StatusTone }> = {
  active: { label: 'Active', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
  blocked: { label: 'Blocked', tone: 'danger' },
};

export const reportStatusCopy: Record<ReportStatus, { label: string; tone: StatusTone }> = {
  open: { label: 'Open', tone: 'brand' },
  reviewing: { label: 'Reviewing', tone: 'brand' },
  resolved: { label: 'Resolved', tone: 'success' },
  dismissed: { label: 'Dismissed', tone: 'brand' },
};

export const staffRoleLabel: Record<StaffRole, string> = {
  admin: 'Admin',
  moderator: 'Moderator',
};

/** Picker label for a community type ("Other" rather than the list's generic "Community"). */
export function communityTypeOption(type: CommunityType): string {
  return type === 'other' ? 'Other' : communityTypeLabel(type);
}

/** Next states an admin can move a report to (resolved and dismissed are final). */
export function reportTransitions(status: ReportStatus): ReportStatus[] {
  switch (status) {
    case 'open':
      return ['reviewing', 'resolved', 'dismissed'];
    case 'reviewing':
      return ['resolved', 'dismissed'];
    default:
      return [];
  }
}

export const reportActionLabel: Record<ReportStatus, string> = {
  open: 'Reopen',
  reviewing: 'Start review',
  resolved: 'Resolve',
  dismissed: 'Dismiss',
};

/** Status changes offered for a user (staff accounts are managed by the operator). */
export function userStatusTransitions(status: AccountStatus): AccountStatus[] {
  return accountStatuses.filter((s) => s !== status);
}

export const userStatusActionLabel: Record<AccountStatus, string> = {
  active: 'Reinstate',
  suspended: 'Suspend',
  blocked: 'Block',
};

const actionLabels: Record<string, string> = {
  membership_approved: 'Approved a membership request',
  membership_rejected: 'Declined a membership request',
  community_created: 'Created a community',
  community_updated: 'Edited a community',
  community_archived: 'Archived a community',
  user_status_changed: 'Changed an account status',
  report_reviewing: 'Started reviewing a report',
  report_resolved: 'Resolved a report',
  report_dismissed: 'Dismissed a report',
  report_chat_viewed: 'Viewed a reported ride chat',
  report_message_hidden: 'Hid a ride chat message',
};

const fieldLabels: Record<string, string> = {
  name: 'name',
  type: 'type',
  description: 'description',
  access_type: 'access',
};

const statusWord = (value: unknown): string | null =>
  isOneOf(accountStatuses, value)
    ? accountStatusCopy[value].label
    : isOneOf(reportStatuses, value)
      ? reportStatusCopy[value].label
      : null;

/** One line for an audit entry: what was done and, where recorded, what changed. */
export function describeAction(action: Pick<AdminAction, 'actionType' | 'metadata'>): string {
  const label = actionLabels[action.actionType] ?? action.actionType;
  const { metadata } = action;
  if (action.actionType === 'community_updated') {
    const after = asRecord(metadata.after);
    const fields = after ? Object.keys(after).map((key) => fieldLabels[key] ?? key) : [];
    return fields.length ? `${label}: changed ${fields.join(', ')}` : label;
  }
  if (metadata.via === 'community_opened') {
    return `${label} (the community was made open)`;
  }
  const from = statusWord(metadata.from);
  const to = statusWord(metadata.to);
  return from && to ? `${label}: ${from} → ${to}` : label;
}

// ---------------------------------------------------------------------------------------
// Validation (the database validates again; this is for the form)
// ---------------------------------------------------------------------------------------

export function reasonError(reason: string): string | undefined {
  const trimmed = reason.trim();
  if (!trimmed) return 'Add a reason. It’s recorded in the audit log.';
  if (trimmed.length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  return undefined;
}

export interface CommunityInputErrors {
  name?: string;
  description?: string;
}

export function communityInputErrors(input: CommunityInput): CommunityInputErrors {
  const errors: CommunityInputErrors = {};
  const name = input.name.trim();
  if (!name) errors.name = 'Enter a name.';
  else if (name.length > COMMUNITY_NAME_MAX)
    errors.name = `Keep the name under ${COMMUNITY_NAME_MAX} characters.`;
  if (input.description.trim().length > COMMUNITY_DESCRIPTION_MAX) {
    errors.description = `Keep the description under ${COMMUNITY_DESCRIPTION_MAX} characters.`;
  }
  return errors;
}
