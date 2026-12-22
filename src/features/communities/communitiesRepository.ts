import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';

/** `community_members.status` (changelog 001). */
export type MembershipStatus = 'pending' | 'active' | 'rejected' | 'left' | 'removed';
/** `communities.type` (changelog 001). */
export type CommunityType =
  'college' | 'batch' | 'locality' | 'transit' | 'airport' | 'activity' | 'company' | 'other';
export type CommunityAccessType = 'open' | 'restricted';

export interface Community {
  id: string;
  name: string;
  type: CommunityType;
  description: string | null;
  logoUrl: string | null;
  accessType: CommunityAccessType;
  /** The signed-in user's own membership, or null if they never joined/requested. */
  membershipStatus: MembershipStatus | null;
  /** Exact count of active members, computed by the database. */
  activeMemberCount: number;
}

/** Keyset cursor: the last row of the previous page (list is ordered by name, then id). */
export interface CommunityCursor {
  name: string;
  id: string;
}

export interface CommunityPage {
  communities: Community[];
  /** Null when there are no more pages. */
  nextCursor: CommunityCursor | null;
}

export type CommunityErrorKind =
  | 'offline'
  | 'sessionExpired'
  | 'profileMissing'
  | 'unavailable'
  | 'rejected'
  | 'removed'
  | 'notActive'
  | 'accountRestricted'
  | 'deletionPending'
  | 'forbidden'
  | 'unknown';

export interface CommunityError {
  kind: CommunityErrorKind;
  message: string;
}

export type CommunityResult<T> = { ok: true; data: T } | { ok: false; error: CommunityError };

const messages: Record<CommunityErrorKind, string> = {
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  profileMissing: 'Finish setting up your profile before joining communities.',
  unavailable: 'This community is no longer available.',
  rejected: 'Your request to join this community wasn’t approved.',
  removed: 'You were removed from this community and can’t rejoin it yourself.',
  notActive: 'You can only leave a community you’ve joined.',
  accountRestricted:
    'Your account is restricted, so you can’t join communities right now. Contact the VROAM team if you think this is a mistake.',
  deletionPending:
    'You’ve asked for your account to be deleted, so you can’t start anything new. To keep using VROAM, cancel the request in Profile → Delete account.',
  forbidden: 'You don’t have permission to do that.',
  unknown: 'Something went wrong. Please try again.',
};

/** Error codes raised by the changelog 004 membership functions and 012 account status. */
const membershipCodes: Record<string, CommunityErrorKind> = {
  VRC01: 'unavailable',
  VRC02: 'rejected',
  VRC03: 'removed',
  VRC04: 'notActive',
  VRU01: 'accountRestricted',
  VRD06: 'deletionPending',
};

/** Maps PostgREST/Postgres errors to user-facing categories. Exported for tests. */
export function toCommunityError(error: Pick<PostgrestError, 'code' | 'message'>): CommunityError {
  const membershipKind = membershipCodes[error.code];
  if (membershipKind) return { kind: membershipKind, message: messages[membershipKind] };

  const general = toRepositoryError(error).kind;
  const kind: CommunityErrorKind =
    general === 'offline' ||
    general === 'sessionExpired' ||
    general === 'profileMissing' ||
    general === 'forbidden'
      ? general
      : 'unknown';
  return { kind, message: messages[kind] };
}

const fail = <T>(error: Pick<PostgrestError, 'code' | 'message'>): CommunityResult<T> => ({
  ok: false,
  error: toCommunityError(error),
});

const unexpectedResponse = <T>(): CommunityResult<T> => ({
  ok: false,
  error: { kind: 'unknown', message: messages.unknown },
});

const membershipStatuses: readonly MembershipStatus[] = [
  'pending',
  'active',
  'rejected',
  'left',
  'removed',
];
const communityTypes: readonly CommunityType[] = [
  'college',
  'batch',
  'locality',
  'transit',
  'airport',
  'activity',
  'company',
  'other',
];

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

const optionalText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

/** Validates one `list_communities`/`list_my_communities` row. Exported for tests. */
export function parseCommunityRow(row: unknown): Community | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const count =
    typeof r.active_member_count === 'string'
      ? Number(r.active_member_count)
      : r.active_member_count;
  if (
    typeof r.id !== 'string' ||
    typeof r.name !== 'string' ||
    !isOneOf(communityTypes, r.type) ||
    (r.access_type !== 'open' && r.access_type !== 'restricted') ||
    (r.membership_status !== null && !isOneOf(membershipStatuses, r.membership_status)) ||
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 0
  ) {
    return null;
  }
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    description: optionalText(r.description),
    logoUrl: optionalText(r.logo_url),
    accessType: r.access_type,
    membershipStatus: r.membership_status,
    activeMemberCount: count,
  };
}

const parseRows = (data: unknown): Community[] | null => {
  if (!Array.isArray(data)) return null;
  const parsed = data.map(parseCommunityRow);
  return parsed.every((c): c is Community => c !== null) ? parsed : null;
};

export const COMMUNITY_PAGE_SIZE = 30;

export interface CommunitiesRepository {
  listCommunities(cursor: CommunityCursor | null): Promise<CommunityResult<CommunityPage>>;
  listMyCommunities(): Promise<CommunityResult<Community[]>>;
  join(communityId: string): Promise<CommunityResult<MembershipStatus>>;
  leave(communityId: string): Promise<CommunityResult<MembershipStatus>>;
}

/**
 * Data access for communities. Reads and writes go through the changelog 004 functions,
 * which act only for the signed-in user; the client never writes membership rows directly.
 */
export function createCommunitiesRepository(client: SupabaseClient): CommunitiesRepository {
  const changeMembership = async (fn: 'join_community' | 'leave_community', id: string) => {
    const { data, error } = await client.rpc(fn, { p_community_id: id });
    if (error) return fail<MembershipStatus>(error);
    return isOneOf(membershipStatuses, data)
      ? ({ ok: true, data } as const)
      : unexpectedResponse<MembershipStatus>();
  };

  return {
    async listCommunities(cursor) {
      const { data, error } = await client.rpc('list_communities', {
        p_after_name: cursor?.name ?? null,
        p_after_id: cursor?.id ?? null,
        p_limit: COMMUNITY_PAGE_SIZE,
      });
      if (error) return fail(error);
      const communities = parseRows(data);
      if (!communities) return unexpectedResponse();
      const last = communities[communities.length - 1];
      return {
        ok: true,
        data: {
          communities,
          nextCursor:
            communities.length === COMMUNITY_PAGE_SIZE && last
              ? { name: last.name, id: last.id }
              : null,
        },
      };
    },

    async listMyCommunities() {
      const { data, error } = await client.rpc('list_my_communities');
      if (error) return fail(error);
      const communities = parseRows(data);
      return communities ? { ok: true, data: communities } : unexpectedResponse();
    },

    join: (id) => changeMembership('join_community', id),
    leave: (id) => changeMembership('leave_community', id),
  };
}
