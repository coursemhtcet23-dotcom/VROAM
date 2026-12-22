import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';
import type { Page } from '../rides/usePagedList';
import {
  parseBlockerHint,
  parseDeletionRequest,
  parseMyAccountDeletion,
  type DeletionBlocker,
  type DeletionRequest,
  type DeletionRequestCursor,
  type MyAccountDeletion,
} from './accountDeletion';
import {
  ADMIN_PAGE_SIZE,
  parseAccountAccess,
  parseAdminAction,
  parseAdminCommunity,
  parseAdminReport,
  parseAdminUser,
  parseMembershipRequest,
  type AccountAccess,
  type AccountStatus,
  type AdminAction,
  type AdminCommunity,
  type AdminReport,
  type AdminUser,
  type BeforeCursor,
  type CommunityInput,
  type CommunityStatus,
  type MembershipRequest,
  type MembershipRequestCursor,
  type NameCursor,
  type ReportStatus,
} from './admin';

export type AdminErrorKind =
  | 'notAuthorized'
  | 'notFound'
  | 'invalid'
  | 'stateChanged'
  | 'protectedAccount'
  | 'duplicateName'
  | 'otherAccountRestricted'
  | 'deletionBlocked'
  | 'staffDeletion'
  | 'alreadyDeleted'
  | 'noDeletionRequest'
  | 'deletedAccount'
  | 'offline'
  | 'sessionExpired'
  | 'forbidden'
  | 'unknown';

export interface AdminError {
  kind: AdminErrorKind;
  message: string;
  /** For deletionBlocked: what must be finished first. */
  blockers?: DeletionBlocker[];
}

export type AdminResult<T> = { ok: true; data: T } | { ok: false; error: AdminError };

const messages: Record<AdminErrorKind, string> = {
  notAuthorized: 'You don’t have permission to do this. Admin tools are only for VROAM staff.',
  notFound: 'This item no longer exists. Go back and refresh.',
  invalid: 'Check the details and the reason (up to 500 characters), then try again.',
  stateChanged: 'This has already changed. Refresh to see its current state.',
  protectedAccount:
    'You can’t change your own account or another staff member’s account. Staff accounts are managed by the operator.',
  duplicateName: 'A community with this name already exists. Choose a different name.',
  otherAccountRestricted:
    'This person’s account is restricted, so their request can’t be approved. You can decline it instead.',
  deletionBlocked: 'Some rides or payments need to be finished first.',
  staffDeletion:
    'Staff accounts can’t be deleted from the app. Ask the VROAM operator to remove the staff role first.',
  alreadyDeleted: 'This account has already been deleted.',
  noDeletionRequest: 'There’s no deletion request to cancel.',
  deletedAccount: 'This account was deleted and can’t be changed or reinstated.',
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  forbidden: 'You don’t have permission to do that.',
  unknown: 'Something went wrong. Please try again.',
};

/** Error codes raised by the changelog 012 admin and 014 account deletion functions. */
const adminCodes: Record<string, AdminErrorKind> = {
  VRA01: 'notAuthorized',
  VRA02: 'notFound',
  VRA03: 'invalid',
  VRA04: 'stateChanged',
  VRA05: 'protectedAccount',
  VRA06: 'duplicateName',
  VRU02: 'otherAccountRestricted',
  VRD01: 'noDeletionRequest',
  VRD02: 'deletionBlocked',
  VRD03: 'staffDeletion',
  VRD04: 'alreadyDeleted',
  VRD05: 'deletedAccount',
};

/** Exported for tests. */
export function toAdminError(
  error: Pick<PostgrestError, 'code' | 'message'> & { hint?: string | null },
): AdminError {
  const adminKind = adminCodes[error.code];
  if (adminKind === 'deletionBlocked') {
    return {
      kind: adminKind,
      message: messages[adminKind],
      blockers: parseBlockerHint(error.hint),
    };
  }
  if (adminKind) return { kind: adminKind, message: messages[adminKind] };
  const general = toRepositoryError(error).kind;
  const kind: AdminErrorKind =
    general === 'offline' || general === 'sessionExpired' || general === 'forbidden'
      ? general
      : 'unknown';
  return { kind, message: messages[kind] };
}

const fail = <T>(
  error: Pick<PostgrestError, 'code' | 'message'> & { hint?: string | null },
): AdminResult<T> => ({
  ok: false,
  error: toAdminError(error),
});
const unexpected = <T>(): AdminResult<T> => ({
  ok: false,
  error: { kind: 'unknown', message: messages.unknown },
});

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

/** A page plus the next cursor, which exists only when the page came back full. */
function toPage<T, C>(items: T[], cursorOf: (last: T) => C): Page<T, C> {
  const last = items[items.length - 1];
  return { items, nextCursor: items.length === ADMIN_PAGE_SIZE && last ? cursorOf(last) : null };
}

export interface UserQuery {
  text: string;
  status: AccountStatus | null;
}

export interface AdminRepository {
  /** The signed-in user's own account status and staff role. */
  getMyAccess(): Promise<AdminResult<AccountAccess>>;
  listMembershipRequests(
    cursor: MembershipRequestCursor | null,
  ): Promise<AdminResult<Page<MembershipRequest, MembershipRequestCursor>>>;
  decideMembership(
    membershipId: string,
    approve: boolean,
    reason: string,
  ): Promise<AdminResult<'active' | 'rejected'>>;
  listCommunities(
    status: CommunityStatus,
    cursor: NameCursor | null,
  ): Promise<AdminResult<Page<AdminCommunity, NameCursor>>>;
  /** Returns the new community's id; a retry with the same requestKey returns the same id. */
  createCommunity(
    requestKey: string,
    input: CommunityInput,
    reason: string,
  ): Promise<AdminResult<string>>;
  /** Returns how many pending requests were approved because the community became open. */
  updateCommunity(id: string, input: CommunityInput, reason: string): Promise<AdminResult<number>>;
  archiveCommunity(id: string, reason: string): Promise<AdminResult<'archived'>>;
  listUsers(
    query: UserQuery,
    cursor: NameCursor | null,
  ): Promise<AdminResult<Page<AdminUser, NameCursor>>>;
  setUserStatus(
    userId: string,
    status: AccountStatus,
    reason: string,
  ): Promise<AdminResult<AccountStatus>>;
  listReports(
    status: ReportStatus | null,
    cursor: BeforeCursor | null,
  ): Promise<AdminResult<Page<AdminReport, BeforeCursor>>>;
  updateReport(
    reportId: string,
    status: ReportStatus,
    reason: string,
  ): Promise<AdminResult<ReportStatus>>;
  listActions(cursor: BeforeCursor | null): Promise<AdminResult<Page<AdminAction, BeforeCursor>>>;
  /** The signed-in user's own latest deletion request and what blocks deleting now. */
  getMyDeletion(): Promise<AdminResult<MyAccountDeletion>>;
  /** Asks for the signed-in user's own account to be deleted; repeating changes nothing. */
  requestDeletion(): Promise<AdminResult<'requested'>>;
  cancelDeletion(): Promise<AdminResult<'cancelled'>>;
  /** Admins only: pending requests, oldest first. */
  listDeletionRequests(
    cursor: DeletionRequestCursor | null,
  ): Promise<AdminResult<Page<DeletionRequest, DeletionRequestCursor>>>;
  processDeletion(requestId: string, reason: string): Promise<AdminResult<'completed'>>;
}

const communityArgs = (input: CommunityInput) => ({
  p_name: input.name.trim(),
  p_type: input.type,
  p_description: input.description.trim() || null,
  p_access_type: input.accessType,
});

/**
 * Data access for the admin tools. Every call goes through a changelog 012 function that
 * checks the caller's role and writes the audit row in the same transaction.
 */
export function createAdminRepository(client: SupabaseClient): AdminRepository {
  const list = async <T, C>(
    fn: string,
    args: Record<string, unknown>,
    parse: (row: unknown) => T | null,
    cursorOf: (last: T) => C,
  ): Promise<AdminResult<Page<T, C>>> => {
    const { data, error } = await client.rpc(fn, { ...args, p_limit: ADMIN_PAGE_SIZE });
    if (error) return fail(error);
    const items = parseRows(data, parse);
    return items ? { ok: true, data: toPage(items, cursorOf) } : unexpected();
  };

  const scalar = async <T>(
    fn: string,
    args: Record<string, unknown>,
    accept: (data: unknown) => data is T,
  ): Promise<AdminResult<T>> => {
    const { data, error } = await client.rpc(fn, args);
    if (error) return fail(error);
    return accept(data) ? { ok: true, data } : unexpected();
  };

  const isString = (data: unknown): data is string => typeof data === 'string';
  const isOneOf =
    <T extends string>(...options: T[]) =>
    (data: unknown): data is T =>
      typeof data === 'string' && (options as string[]).includes(data);
  const isCount = (data: unknown): data is number =>
    typeof data === 'number' && Number.isSafeInteger(data) && data >= 0;

  return {
    async getMyAccess() {
      const { data, error } = await client.rpc('get_my_account_access');
      if (error) return fail(error);
      const access = Array.isArray(data) && data.length === 1 ? parseAccountAccess(data[0]) : null;
      return access ? { ok: true, data: access } : unexpected();
    },

    listMembershipRequests: (cursor) =>
      list(
        'admin_list_membership_requests',
        {
          p_after_requested_at: cursor?.afterRequestedAt ?? null,
          p_after_id: cursor?.afterId ?? null,
        },
        parseMembershipRequest,
        (last) => ({ afterRequestedAt: last.requestedAtRaw, afterId: last.membershipId }),
      ),

    decideMembership: (membershipId, approve, reason) =>
      scalar(
        'admin_decide_membership',
        { p_membership_id: membershipId, p_approve: approve, p_reason: reason.trim() },
        isOneOf('active', 'rejected'),
      ),

    listCommunities: (status, cursor) =>
      list(
        'admin_list_communities',
        {
          p_status: status,
          p_after_name: cursor?.afterName ?? null,
          p_after_id: cursor?.afterId ?? null,
        },
        parseAdminCommunity,
        (last) => ({ afterName: last.name, afterId: last.id }),
      ),

    createCommunity: (requestKey, input, reason) =>
      scalar(
        'admin_create_community',
        { p_request_key: requestKey, ...communityArgs(input), p_reason: reason.trim() },
        isString,
      ),

    updateCommunity: (id, input, reason) =>
      scalar(
        'admin_update_community',
        { p_community_id: id, ...communityArgs(input), p_reason: reason.trim() },
        isCount,
      ),

    archiveCommunity: (id, reason) =>
      scalar(
        'admin_archive_community',
        { p_community_id: id, p_reason: reason.trim() },
        isOneOf('archived'),
      ),

    listUsers: (query, cursor) =>
      list(
        'admin_list_users',
        {
          p_query: query.text.trim() || null,
          p_status: query.status,
          p_after_name: cursor?.afterName ?? null,
          p_after_id: cursor?.afterId ?? null,
        },
        parseAdminUser,
        (last) => ({ afterName: last.displayName, afterId: last.userId }),
      ),

    setUserStatus: (userId, status, reason) =>
      scalar(
        'admin_set_user_status',
        { p_user_id: userId, p_status: status, p_reason: reason.trim() },
        isOneOf<AccountStatus>('active', 'suspended', 'blocked'),
      ),

    listReports: (status, cursor) =>
      list(
        'admin_list_reports',
        {
          p_status: status,
          p_before_created_at: cursor?.beforeCreatedAt ?? null,
          p_before_id: cursor?.beforeId ?? null,
        },
        parseAdminReport,
        (last) => ({ beforeCreatedAt: last.createdAtRaw, beforeId: last.reportId }),
      ),

    updateReport: (reportId, status, reason) =>
      scalar(
        'admin_update_report',
        { p_report_id: reportId, p_status: status, p_reason: reason.trim() },
        isOneOf<ReportStatus>('open', 'reviewing', 'resolved', 'dismissed'),
      ),

    listActions: (cursor) =>
      list(
        'admin_list_actions',
        {
          p_target_type: null,
          p_target_id: null,
          p_before_created_at: cursor?.beforeCreatedAt ?? null,
          p_before_id: cursor?.beforeId ?? null,
        },
        parseAdminAction,
        (last) => ({ beforeCreatedAt: last.createdAtRaw, beforeId: last.actionId }),
      ),

    async getMyDeletion() {
      const { data, error } = await client.rpc('get_my_account_deletion');
      if (error) return fail(error);
      const mine =
        Array.isArray(data) && data.length === 1 ? parseMyAccountDeletion(data[0]) : null;
      return mine ? { ok: true, data: mine } : unexpected();
    },

    requestDeletion: () => scalar('request_account_deletion', {}, isOneOf('requested')),

    cancelDeletion: () => scalar('cancel_account_deletion', {}, isOneOf('cancelled')),

    listDeletionRequests: (cursor) =>
      list(
        'admin_list_deletion_requests',
        {
          p_after_requested_at: cursor?.afterRequestedAt ?? null,
          p_after_id: cursor?.afterId ?? null,
        },
        parseDeletionRequest,
        (last) => ({ afterRequestedAt: last.requestedAtRaw, afterId: last.requestId }),
      ),

    processDeletion: (requestId, reason) =>
      scalar(
        'admin_process_account_deletion',
        { p_request_id: requestId, p_reason: reason.trim() },
        isOneOf('completed'),
      ),
  };
}
