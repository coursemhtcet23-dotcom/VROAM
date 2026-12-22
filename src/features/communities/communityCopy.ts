import type { StatusTone } from '../../components/StatusPill';
import type { Community, CommunityType, MembershipStatus } from './communitiesRepository';

/** Second line of a selection row (Figma 2:18 copy). */
export function accessLine(community: Pick<Community, 'accessType'>): string {
  return community.accessType === 'open'
    ? 'Open · Join instantly'
    : 'Restricted · Admin approves requests';
}

const typeLabels: Record<CommunityType, string> = {
  college: 'College',
  batch: 'Batch',
  locality: 'Locality',
  transit: 'Transit',
  airport: 'Airport',
  activity: 'Activity',
  company: 'Company',
  other: 'Community',
};

export function communityTypeLabel(type: CommunityType): string {
  return typeLabels[type];
}

/** Third line: community type, then the admin-written description when there is one. */
export function detailLine(community: Pick<Community, 'type' | 'description'>): string {
  const type = typeLabels[community.type];
  return community.description ? `${type} · ${community.description}` : type;
}

/**
 * Membership states that can't be toggled from the list. `left` (and no membership) are
 * absent because those rows can be selected to join again.
 */
export function membershipPill(
  status: MembershipStatus | null,
): { label: string; tone: StatusTone } | null {
  switch (status) {
    case 'active':
      return { label: 'Joined', tone: 'success' };
    case 'pending':
      return { label: 'Pending approval', tone: 'brand' };
    case 'rejected':
      return { label: 'Not approved', tone: 'danger' };
    case 'removed':
      return { label: 'Removed', tone: 'danger' };
    default:
      return null;
  }
}

/** Whether the row offers a checkbox to join/request. */
export function isJoinable(status: MembershipStatus | null): boolean {
  return status === null || status === 'left';
}

const compact = (value: number, divisor: number, suffix: string) => {
  const rounded = Math.round((value / divisor) * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}${suffix}`;
};

/** "1 member", "950 members", "12.4K members", "12K members", "1.2M members" (Figma 2:26). */
export function formatMemberCount(count: number): string {
  if (count === 1) return '1 member';
  if (count < 1000) return `${count} members`;
  if (count < 999_950) return `${compact(count, 1000, 'K')} members`;
  return `${compact(count, 1_000_000, 'M')} members`;
}

/** Secondary line for a Home "My Communities" row. */
export function myCommunitySubtitle(community: Community): string {
  return community.membershipStatus === 'pending'
    ? 'Pending approval'
    : formatMemberCount(community.activeMemberCount);
}
