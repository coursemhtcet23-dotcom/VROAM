import type {
  CommunitiesRepository,
  Community,
} from '../src/features/communities/communitiesRepository';

/** Test fixture only; never used by the app. */
export const community = (overrides: Partial<Community> = {}): Community => ({
  id: 'c-open',
  name: 'Open Group',
  type: 'transit',
  description: null,
  logoUrl: null,
  accessType: 'open',
  membershipStatus: null,
  activeMemberCount: 0,
  ...overrides,
});

/** A repository double whose methods are jest mocks; defaults to empty lists. */
export const fakeCommunitiesRepository = (
  overrides: Partial<jest.Mocked<CommunitiesRepository>> = {},
): jest.Mocked<CommunitiesRepository> => ({
  listCommunities: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { communities: [], nextCursor: null } }),
  listMyCommunities: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  join: jest.fn().mockResolvedValue({ ok: true, data: 'active' }),
  leave: jest.fn().mockResolvedValue({ ok: true, data: 'left' }),
  ...overrides,
});
