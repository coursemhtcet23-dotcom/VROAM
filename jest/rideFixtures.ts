import type { MyJoinRequest, RideRequest } from '../src/features/rides/joinRequests';
import type { LobbyMember, MyRideMembership } from '../src/features/rides/rideLifecycle';
import type { FeedRide, RideDetail, RidesRepository } from '../src/features/rides/ridesRepository';

/** Test fixtures only; never used by the app. */
export const feedRide = (overrides: Partial<FeedRide> = {}): FeedRide => ({
  id: 'ride-1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure: new Date(Date.now() + 2 * 3_600_000),
  seatsLimit: 4,
  rideType: 'cab',
  splitMethod: 'equal',
  filledSeats: 1,
  creatorName: 'Dhruv Shah',
  creatorPhotoUrl: null,
  isCreator: false,
  audienceNames: ['Open Group'],
  ...overrides,
});

export const rideDetail = (overrides: Partial<RideDetail> = {}): RideDetail => ({
  ...feedRide(),
  status: 'open',
  notes: null,
  meetingPoint: null,
  viewerRole: 'community',
  availability: 'open',
  joinable: true,
  ...overrides,
});

/** A repository double whose methods are jest mocks; the feed defaults to empty. */
export const fakeRidesRepository = (
  overrides: Partial<jest.Mocked<RidesRepository>> = {},
): jest.Mocked<RidesRepository> => ({
  createRide: jest.fn().mockResolvedValue({ ok: true, data: 'ride-1' }),
  getMyRide: jest
    .fn()
    .mockResolvedValue({ ok: false, error: { kind: 'notFound', message: 'Not found' } }),
  listCommunityRides: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { rides: [], nextCursor: null } }),
  getRide: jest
    .fn()
    .mockResolvedValue({ ok: false, error: { kind: 'notFound', message: 'Not found' } }),
  requestToJoin: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { requestId: 'request-1', status: 'pending' } }),
  withdrawJoinRequest: jest.fn().mockResolvedValue({ ok: true, data: 'cancelled' }),
  respondToJoinRequest: jest.fn().mockResolvedValue({ ok: true, data: 'accepted' }),
  listRideRequests: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  getMyJoinRequest: jest.fn().mockResolvedValue({ ok: true, data: null }),
  startRide: jest.fn().mockResolvedValue({ ok: true, data: 'in_progress' }),
  leaveRide: jest.fn().mockResolvedValue({ ok: true, data: 'cancelled' }),
  removeRideMember: jest.fn().mockResolvedValue({ ok: true, data: 'removed' }),
  cancelRide: jest.fn().mockResolvedValue({ ok: true, data: 'cancelled' }),
  listRideMembers: jest.fn().mockResolvedValue({ ok: true, data: [] }),
  getMyRideMembership: jest.fn().mockResolvedValue({ ok: true, data: null }),
  ...overrides,
});

export const myJoinRequest = (overrides: Partial<MyJoinRequest> = {}): MyJoinRequest => ({
  id: 'request-1',
  origin: 'Kandivali West',
  destination: 'NMIMS',
  status: 'pending',
  requestedAt: new Date('2026-12-21T10:00:00Z'),
  respondedAt: null,
  ...overrides,
});

export const rideRequest = (overrides: Partial<RideRequest> = {}): RideRequest => ({
  ...myJoinRequest(),
  requesterName: 'Akanksha Iyer',
  requesterPhotoUrl: null,
  ...overrides,
});

export const lobbyMember = (overrides: Partial<LobbyMember> = {}): LobbyMember => ({
  id: 'member-1',
  name: 'Akanksha Iyer',
  photoUrl: null,
  origin: 'Kandivali West',
  destination: 'NMIMS',
  isCreator: false,
  joinedAt: new Date('2026-12-21T10:05:00Z'),
  ...overrides,
});

export const myRideMembership = (overrides: Partial<MyRideMembership> = {}): MyRideMembership => ({
  memberId: 'member-1',
  status: 'active',
  origin: 'Kandivali West',
  destination: 'NMIMS',
  leftAt: null,
  ride: {
    origin: 'Borivali West',
    destination: 'NMIMS',
    departure: new Date(Date.now() + 2 * 3_600_000),
    status: 'open',
    creatorName: 'Dhruv Shah',
  },
  ...overrides,
});
