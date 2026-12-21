import { community } from '../../../../jest/communityFixtures';
import {
  accessLine,
  detailLine,
  formatMemberCount,
  isJoinable,
  membershipPill,
  myCommunitySubtitle,
} from '../communityCopy';

describe('community copy', () => {
  it('uses the Figma access copy', () => {
    expect(accessLine({ accessType: 'open' })).toBe('Open · Join instantly');
    expect(accessLine({ accessType: 'restricted' })).toBe('Restricted · Admin approves requests');
  });

  it('shows the type and, when present, the description', () => {
    expect(detailLine({ type: 'college', description: null })).toBe('College');
    expect(detailLine({ type: 'transit', description: 'Churchgate to Virar' })).toBe(
      'Transit · Churchgate to Virar',
    );
  });

  it.each([
    [0, '0 members'],
    [1, '1 member'],
    [950, '950 members'],
    [12_000, '12K members'],
    [12_400, '12.4K members'],
    [999_949, '999.9K members'],
    [999_950, '1M members'],
    [1_250_000, '1.3M members'],
  ])('formats %d as %s', (count, text) => {
    expect(formatMemberCount(count)).toBe(text);
  });

  it('only lets new and left memberships be selected', () => {
    expect(isJoinable(null)).toBe(true);
    expect(isJoinable('left')).toBe(true);
    for (const status of ['active', 'pending', 'rejected', 'removed'] as const) {
      expect(isJoinable(status)).toBe(false);
    }
  });

  it('labels each non-selectable state', () => {
    expect(membershipPill('active')).toEqual({ label: 'Joined', tone: 'success' });
    expect(membershipPill('pending')).toEqual({ label: 'Pending approval', tone: 'brand' });
    expect(membershipPill('rejected')).toEqual({ label: 'Not approved', tone: 'danger' });
    expect(membershipPill('removed')).toEqual({ label: 'Removed', tone: 'danger' });
    expect(membershipPill('left')).toBeNull();
  });

  it('shows member counts only for active Home rows', () => {
    expect(
      myCommunitySubtitle(community({ membershipStatus: 'active', activeMemberCount: 2300 })),
    ).toBe('2.3K members');
    expect(
      myCommunitySubtitle(community({ membershipStatus: 'pending', activeMemberCount: 2300 })),
    ).toBe('Pending approval');
  });
});
