import {
  communityInputErrors,
  describeAction,
  parseAccountAccess,
  parseAdminAction,
  parseAdminCommunity,
  parseAdminReport,
  parseAdminUser,
  parseMembershipRequest,
  reasonError,
  reportTransitions,
  userStatusTransitions,
} from '../admin';

const requestRow = {
  membership_id: 'm1',
  community_id: 'c1',
  community_name: 'Beta',
  user_id: 'u1',
  display_name: 'Alice Iyer',
  profile_photo_url: null,
  account_status: 'active',
  requested_at: '2026-12-22T06:00:00.123456+00:00',
};

const communityRow = {
  id: 'c1',
  name: 'Beta',
  type: 'company',
  description: '',
  access_type: 'restricted',
  status: 'active',
  active_member_count: '12',
  pending_request_count: 2,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const reportRow = {
  report_id: 'r1',
  reporter_id: 'u1',
  reporter_name: 'Alice Iyer',
  reported_user_id: 'u2',
  reported_user_name: 'Dave Rao',
  reported_user_status: 'suspended',
  ride_id: null,
  ride_origin: null,
  ride_destination: null,
  reason: 'no_show',
  description: null,
  status: 'resolved',
  created_at: '2026-12-22T06:00:00Z',
  resolved_at: '2026-12-22T07:00:00Z',
};

describe('parsers', () => {
  it('parses account access and rejects unknown roles or statuses', () => {
    expect(parseAccountAccess({ account_status: 'active', staff_role: null })).toEqual({
      accountStatus: 'active',
      staffRole: null,
    });
    expect(parseAccountAccess({ account_status: 'blocked', staff_role: 'moderator' })).toEqual({
      accountStatus: 'blocked',
      staffRole: 'moderator',
    });
    expect(parseAccountAccess({ account_status: 'active', staff_role: 'owner' })).toBeNull();
    expect(parseAccountAccess({ account_status: 'deleted', staff_role: null })).toBeNull();
    expect(parseAccountAccess(null)).toBeNull();
  });

  it('parses a membership request, keeping the exact time for the cursor', () => {
    expect(parseMembershipRequest(requestRow)).toMatchObject({
      membershipId: 'm1',
      communityName: 'Beta',
      displayName: 'Alice Iyer',
      accountStatus: 'active',
      requestedAtRaw: '2026-12-22T06:00:00.123456+00:00',
    });
    expect(parseMembershipRequest({ ...requestRow, requested_at: 'soon' })).toBeNull();
    expect(parseMembershipRequest({ ...requestRow, account_status: 'gone' })).toBeNull();
  });

  it('parses a community with numeric or string counts and a blank description', () => {
    expect(parseAdminCommunity(communityRow)).toEqual({
      id: 'c1',
      name: 'Beta',
      type: 'company',
      description: null,
      accessType: 'restricted',
      status: 'active',
      activeMemberCount: 12,
      pendingRequestCount: 2,
    });
    expect(parseAdminCommunity({ ...communityRow, active_member_count: -1 })).toBeNull();
    expect(parseAdminCommunity({ ...communityRow, status: 'deleted' })).toBeNull();
    expect(parseAdminCommunity({ ...communityRow, type: 'castle' })).toBeNull();
  });

  it('parses users, reports and audit actions', () => {
    expect(
      parseAdminUser({
        user_id: 'u1',
        display_name: 'Bob',
        profile_photo_url: '',
        account_status: 'suspended',
        staff_role: null,
        created_at: '2026-11-01T00:00:00Z',
      }),
    ).toMatchObject({
      userId: 'u1',
      profilePhotoUrl: null,
      accountStatus: 'suspended',
      staffRole: null,
    });
    expect(parseAdminReport(reportRow)).toMatchObject({
      reportId: 'r1',
      reportedUserStatus: 'suspended',
      status: 'resolved',
      rideOrigin: null,
      resolvedAt: new Date('2026-12-22T07:00:00Z'),
    });
    expect(parseAdminReport({ ...reportRow, status: 'closed' })).toBeNull();
    const action = {
      action_id: 'a1',
      admin_user_id: 'u9',
      admin_name: 'Ana',
      action_type: 'community_archived',
      target_type: 'community',
      target_id: 'c1',
      target_label: null,
      reason: 'Merged',
      metadata: { from: 'active', to: 'archived' },
      created_at: '2026-12-22T09:00:00.5+00:00',
    };
    expect(parseAdminAction(action)).toMatchObject({
      actionId: 'a1',
      targetLabel: null,
      createdAtRaw: action.created_at,
    });
    expect(parseAdminAction({ ...action, metadata: [] })).toBeNull();
  });
});

describe('describeAction', () => {
  it.each([
    [
      'user_status_changed',
      { from: 'active', to: 'suspended' },
      'Changed an account status: Active → Suspended',
    ],
    [
      'report_resolved',
      { from: 'reviewing', to: 'resolved' },
      'Resolved a report: Reviewing → Resolved',
    ],
    ['membership_approved', { from: 'pending', to: 'active' }, 'Approved a membership request'],
    [
      'membership_approved',
      { from: 'pending', to: 'active', via: 'community_opened' },
      'Approved a membership request (the community was made open)',
    ],
    ['community_archived', { from: 'active', to: 'archived' }, 'Archived a community'],
    [
      'community_updated',
      { before: { name: 'A' }, after: { name: 'B', access_type: 'open' } },
      'Edited a community: changed name, access',
    ],
    ['something_new', {}, 'something_new'],
  ])('%s %j', (actionType, metadata, expected) => {
    expect(describeAction({ actionType, metadata })).toBe(expected);
  });
});

describe('transitions and validation', () => {
  it('offers only the next report states; resolved and dismissed are final', () => {
    expect(reportTransitions('open')).toEqual(['reviewing', 'resolved', 'dismissed']);
    expect(reportTransitions('reviewing')).toEqual(['resolved', 'dismissed']);
    expect(reportTransitions('resolved')).toEqual([]);
    expect(reportTransitions('dismissed')).toEqual([]);
  });

  it('offers every other account status', () => {
    expect(userStatusTransitions('active')).toEqual(['suspended', 'blocked']);
    expect(userStatusTransitions('blocked')).toEqual(['active', 'suspended']);
  });

  it('requires a reason of up to 500 characters', () => {
    expect(reasonError('   ')).toMatch(/Add a reason/);
    expect(reasonError('x'.repeat(501))).toMatch(/under 500/);
    expect(reasonError(' ok ')).toBeUndefined();
  });

  it('checks community names and descriptions against the database limits', () => {
    const input = {
      name: ' ',
      type: 'college' as const,
      description: '',
      accessType: 'open' as const,
    };
    expect(communityInputErrors(input)).toEqual({ name: 'Enter a name.' });
    expect(
      communityInputErrors({ ...input, name: 'x'.repeat(81), description: 'y'.repeat(501) }),
    ).toEqual({
      name: 'Keep the name under 80 characters.',
      description: 'Keep the description under 500 characters.',
    });
    expect(communityInputErrors({ ...input, name: 'NMIMS' })).toEqual({});
  });
});
