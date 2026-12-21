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
  ...overrides,
});
