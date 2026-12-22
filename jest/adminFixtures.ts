import type {
  AccountAccess,
  AdminAction,
  AdminCommunity,
  AdminReport,
  AdminUser,
  MembershipRequest,
} from '../src/features/admin/admin';
import type { DeletionRequest, MyAccountDeletion } from '../src/features/admin/accountDeletion';
import type { AdminRepository } from '../src/features/admin/adminRepository';

/** Test fixtures only; never used by the app. */
const emptyPage = { ok: true as const, data: { items: [], nextCursor: null } };

export const accountAccess = (overrides: Partial<AccountAccess> = {}): AccountAccess => ({
  accountStatus: 'active',
  staffRole: null,
  ...overrides,
});

export const membershipRequest = (
  overrides: Partial<MembershipRequest> = {},
): MembershipRequest => ({
  membershipId: 'membership-1',
  communityId: 'community-1',
  communityName: 'Beta Works',
  userId: 'user-1',
  displayName: 'Alice Iyer',
  profilePhotoUrl: null,
  accountStatus: 'active',
  requestedAt: new Date(Date.now() - 3 * 3_600_000),
  requestedAtRaw: '2026-12-22T06:00:00.123456+00:00',
  ...overrides,
});

export const adminCommunity = (overrides: Partial<AdminCommunity> = {}): AdminCommunity => ({
  id: 'community-1',
  name: 'Beta Works',
  type: 'company',
  description: 'Beta employees',
  accessType: 'restricted',
  status: 'active',
  activeMemberCount: 12,
  pendingRequestCount: 2,
  ...overrides,
});

export const adminUser = (overrides: Partial<AdminUser> = {}): AdminUser => ({
  userId: 'user-1',
  displayName: 'Bob Mehta',
  profilePhotoUrl: null,
  accountStatus: 'active',
  staffRole: null,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  ...overrides,
});

export const adminReport = (overrides: Partial<AdminReport> = {}): AdminReport => ({
  reportId: 'report-1',
  reporterName: 'Alice Iyer',
  reportedUserName: 'Dave Rao',
  reportedUserStatus: 'active',
  rideOrigin: 'Borivali West',
  rideDestination: 'NMIMS',
  reason: 'Did not turn up',
  description: null,
  status: 'open',
  createdAt: new Date(Date.now() - 3_600_000),
  createdAtRaw: '2026-12-22T08:00:00.123456+00:00',
  resolvedAt: null,
  ...overrides,
});

export const adminAction = (overrides: Partial<AdminAction> = {}): AdminAction => ({
  actionId: 'action-1',
  adminName: 'Admin Ana',
  actionType: 'user_status_changed',
  targetType: 'user',
  targetLabel: 'Bob Mehta',
  reason: 'Repeated no-shows',
  metadata: { from: 'active', to: 'suspended' },
  createdAt: new Date(Date.now() - 60_000),
  createdAtRaw: '2026-12-22T09:00:00.123456+00:00',
  ...overrides,
});

export const myAccountDeletion = (
  overrides: Partial<MyAccountDeletion> = {},
): MyAccountDeletion => ({
  status: null,
  requestedAt: null,
  blockers: [],
  isStaff: false,
  ...overrides,
});

export const deletionRequest = (overrides: Partial<DeletionRequest> = {}): DeletionRequest => ({
  requestId: 'deletion-1',
  userId: 'user-1',
  displayName: 'Alice Iyer',
  profilePhotoUrl: null,
  accountStatus: 'active',
  requestedAt: new Date(Date.now() - 2 * 3_600_000),
  requestedAtRaw: '2026-12-22T07:00:00.123456+00:00',
  blockers: [],
  isStaff: false,
  ...overrides,
});

/** A repository double whose methods are jest mocks: an ordinary user and empty lists. */
export const fakeAdminRepository = (
  overrides: Partial<jest.Mocked<AdminRepository>> = {},
): jest.Mocked<AdminRepository> => ({
  getMyAccess: jest.fn().mockResolvedValue({ ok: true, data: accountAccess() }),
  listMembershipRequests: jest.fn().mockResolvedValue(emptyPage),
  decideMembership: jest.fn().mockResolvedValue({ ok: true, data: 'active' }),
  listCommunities: jest.fn().mockResolvedValue(emptyPage),
  createCommunity: jest.fn().mockResolvedValue({ ok: true, data: 'community-new' }),
  updateCommunity: jest.fn().mockResolvedValue({ ok: true, data: 0 }),
  archiveCommunity: jest.fn().mockResolvedValue({ ok: true, data: 'archived' }),
  listUsers: jest.fn().mockResolvedValue(emptyPage),
  setUserStatus: jest.fn().mockResolvedValue({ ok: true, data: 'suspended' }),
  listReports: jest.fn().mockResolvedValue(emptyPage),
  updateReport: jest.fn().mockResolvedValue({ ok: true, data: 'reviewing' }),
  listActions: jest.fn().mockResolvedValue(emptyPage),
  getMyDeletion: jest.fn().mockResolvedValue({ ok: true, data: myAccountDeletion() }),
  requestDeletion: jest.fn().mockResolvedValue({ ok: true, data: 'requested' }),
  cancelDeletion: jest.fn().mockResolvedValue({ ok: true, data: 'cancelled' }),
  listDeletionRequests: jest.fn().mockResolvedValue(emptyPage),
  processDeletion: jest.fn().mockResolvedValue({ ok: true, data: 'completed' }),
  ...overrides,
});
