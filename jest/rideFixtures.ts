import type { FareShare, FareSplit } from '../src/features/rides/fares';
import type { MyJoinRequest, RideRequest } from '../src/features/rides/joinRequests';
import type { LobbyMember, MyRideMembership } from '../src/features/rides/rideLifecycle';
import type { FeedRide, RideDetail, RidesRepository } from '../src/features/rides/ridesRepository';
import type { MeterDue, MeterPerson, MeterRide } from '../src/features/rides/meter';
import type { AppNotification } from '../src/features/rides/notifications';
import type { HistoryRide, PaymentHistoryItem } from '../src/features/rides/rideHistory';
import type {
  MyPayment,
  PaymentQr,
  Settlement,
  SettlementPayment,
  UpiHandoff,
} from '../src/features/rides/settlement';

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
  previewRideFare: jest.fn().mockResolvedValue({ ok: true, data: fareSplit({ finalized: false }) }),
  finalizeRideFare: jest.fn().mockResolvedValue({ ok: true, data: 'finalized' }),
  getRideFare: jest.fn().mockResolvedValue({ ok: true, data: null }),
  getMyPayment: jest.fn().mockResolvedValue({ ok: true, data: null }),
  startUpiPayment: jest.fn().mockResolvedValue({ ok: true, data: upiHandoff() }),
  reportPayment: jest.fn().mockResolvedValue({ ok: true, data: 'payer_reported' }),
  cancelPayment: jest.fn().mockResolvedValue({ ok: true, data: 'cancelled' }),
  confirmPayment: jest.fn().mockResolvedValue({ ok: true, data: 'confirmed' }),
  disputePayment: jest.fn().mockResolvedValue({ ok: true, data: 'disputed' }),
  getSettlement: jest.fn().mockResolvedValue({ ok: true, data: settlement() }),
  getPaymentQr: jest.fn().mockResolvedValue({ ok: true, data: [paymentQr()] }),
  completeRide: jest.fn().mockResolvedValue({ ok: true, data: 'completed' }),
  listNotifications: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } }),
  countUnreadNotifications: jest.fn().mockResolvedValue({ ok: true, data: 0 }),
  markNotificationRead: jest
    .fn()
    .mockResolvedValue({ ok: true, data: new Date('2026-12-22T10:00:00Z') }),
  markAllNotificationsRead: jest.fn().mockResolvedValue({ ok: true, data: 0 }),
  listMyRides: jest.fn().mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } }),
  listPaymentHistory: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } }),
  countCompletedRides: jest.fn().mockResolvedValue({ ok: true, data: 0 }),
  getMeterRide: jest.fn().mockResolvedValue({
    ok: true,
    data: { flow: 'total', rideStatus: 'in_progress', canSwitch: false },
  }),
  noteUberOpened: jest.fn().mockResolvedValue({ ok: true, data: null }),
  setFareFlow: jest.fn().mockResolvedValue({ ok: true, data: 'meter' }),
  setInAuto: jest.fn().mockResolvedValue({ ok: true, data: null }),
  recordMeterStop: jest.fn().mockResolvedValue({ ok: true, data: null }),
  correctMeterStop: jest.fn().mockResolvedValue({ ok: true, data: null }),
  proposeCollector: jest.fn().mockResolvedValue({ ok: true, data: 'asked' }),
  respondToCollectorRole: jest.fn().mockResolvedValue({ ok: true, data: 'moved' }),
  handOverCollector: jest.fn().mockResolvedValue({ ok: true, data: null }),
  takeOverCollector: jest.fn().mockResolvedValue({ ok: true, data: null }),
  finishMeterRide: jest.fn().mockResolvedValue({ ok: true, data: 'awaiting_settlement' }),
  reportMeterDue: jest.fn().mockResolvedValue({ ok: true, data: 'payer_reported' }),
  withdrawMeterReport: jest.fn().mockResolvedValue({ ok: true, data: 'unpaid' }),
  confirmMeterDue: jest.fn().mockResolvedValue({ ok: true, data: 'confirmed' }),
  disputeMeterDue: jest.fn().mockResolvedValue({ ok: true, data: 'disputed' }),
  startMeterUpiPayment: jest.fn().mockResolvedValue({ ok: true, data: upiHandoff() }),
  getMeterQr: jest.fn().mockResolvedValue({ ok: true, data: [paymentQr()] }),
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

export const fareShare = (overrides: Partial<FareShare> = {}): FareShare => ({
  memberId: 'member-1',
  name: 'Akanksha Iyer',
  photoUrl: null,
  isCreator: false,
  isViewer: false,
  position: 2,
  distanceHundredths: null,
  amountPaise: 22800,
  ...overrides,
});

/** ₹684 split equally among three people, as the database would return it. */
export const fareSplit = (overrides: Partial<FareSplit> = {}): FareSplit => ({
  farePaise: 68400,
  splitMethod: 'equal',
  calculationVersion: 'fare-v1',
  finalized: true,
  totalDistanceHundredths: null,
  shares: [
    fareShare({
      memberId: 'member-0',
      name: 'Dhruv Shah',
      isCreator: true,
      isViewer: true,
      position: 1,
    }),
    fareShare({ memberId: 'member-1', name: 'Akanksha Iyer', position: 2 }),
    fareShare({ memberId: 'member-2', name: 'Mahir Mehta', position: 3 }),
  ],
  ...overrides,
});

/** The Figma 2:58 distance example: ₹684 across 7.23, 8.21 and 5.51 km. */
export const distanceFareSplit = (overrides: Partial<FareSplit> = {}): FareSplit =>
  fareSplit({
    splitMethod: 'distance',
    totalDistanceHundredths: 2095,
    shares: [
      fareShare({
        memberId: 'member-0',
        name: 'Dhruv Shah',
        isCreator: true,
        isViewer: true,
        position: 1,
        distanceHundredths: 723,
        amountPaise: 23605,
      }),
      fareShare({
        memberId: 'member-1',
        name: 'Akanksha Iyer',
        position: 2,
        distanceHundredths: 821,
        amountPaise: 26805,
      }),
      fareShare({
        memberId: 'member-2',
        name: 'Mahir Mehta',
        position: 3,
        distanceHundredths: 551,
        amountPaise: 17990,
      }),
    ],
    ...overrides,
  });

/** Akanksha's ₹268.05 share of the ₹684 distance example, still unpaid. */
export const myPayment = (overrides: Partial<MyPayment> = {}): MyPayment => ({
  fareShareId: 'share-1',
  amountPaise: 26805,
  farePaise: 68400,
  owedToCreatorPaise: 44795,
  creatorName: 'Dhruv Shah',
  creatorPhotoUrl: null,
  paymentId: null,
  status: 'unpaid',
  method: null,
  reportedAt: null,
  confirmedAt: null,
  payeeUpiAvailable: true,
  rideStatus: 'awaiting_settlement',
  ...overrides,
});

/** A fake payee only; never a real account. */
export const upiHandoff = (overrides: Partial<UpiHandoff> = {}): UpiHandoff => ({
  paymentId: 'payment-1',
  payeeUpiId: 'dhruv.test@oksbi',
  payeeName: 'Dhruv Shah',
  amount: '268.05',
  note: 'VROAM ride to NMIMS',
  ...overrides,
});

export const paymentQr = (overrides: Partial<PaymentQr> = {}): PaymentQr => ({
  fareShareId: 'share-1',
  riderName: 'Asha Rao',
  payeeUpiId: 'dhruv.test@oksbi',
  payeeName: 'Dhruv Shah',
  amount: '268.05',
  note: 'VROAM ride share',
  ...overrides,
});

export const settlementPayment = (
  overrides: Partial<SettlementPayment> = {},
): SettlementPayment => ({
  fareShareId: 'share-1',
  paymentId: null,
  riderName: 'Akanksha Iyer',
  riderPhotoUrl: null,
  amountPaise: 26805,
  status: 'unpaid',
  method: null,
  reportedAt: null,
  confirmedAt: null,
  ...overrides,
});

/** Builds a dashboard whose totals reconcile with its rows, as the database computes them. */
export const settlement = (
  payments: SettlementPayment[] = [
    settlementPayment(),
    settlementPayment({ fareShareId: 'share-2', riderName: 'Mahir Mehta', amountPaise: 17990 }),
  ],
  overrides: Partial<Settlement> = {},
): Settlement => {
  const sum = (status?: SettlementPayment['status']) =>
    payments.filter((p) => !status || p.status === status).reduce((t, p) => t + p.amountPaise, 0);
  const owed = sum();
  const collected = sum('confirmed');
  return {
    rideStatus: 'awaiting_settlement',
    fareEntered: true,
    farePaise: 23605 + owed,
    creatorSharePaise: 23605,
    owedPaise: owed,
    reportedPaise: sum('payer_reported'),
    collectedPaise: collected,
    disputedPaise: sum('disputed'),
    remainingPaise: owed - collected,
    canComplete: owed === collected,
    payments,
    ...overrides,
  };
};

export const appNotification = (overrides: Partial<AppNotification> = {}): AppNotification => ({
  id: 'notification-1',
  type: 'payment_due',
  title: 'Amount due',
  message:
    'You owe Dhruv Shah ₹268.05 for the ride to NMIMS. Pay them directly, then report it in VROAM.',
  rideId: 'ride-1',
  readAt: null,
  createdAt: new Date('2026-12-22T09:55:00Z'),
  createdAtRaw: '2026-12-22T09:55:00.123456+00:00',
  ...overrides,
});

export const historyRide = (overrides: Partial<HistoryRide> = {}): HistoryRide => ({
  rideId: 'ride-1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure: new Date('2026-12-22T02:15:00Z'),
  departureRaw: '2026-12-22T02:15:00+00:00',
  status: 'awaiting_settlement',
  role: 'rider',
  seatStatus: 'active',
  creatorName: 'Dhruv Shah',
  seatsLimit: 4,
  filledSeats: 3,
  farePaise: 68400,
  mySharePaise: 26805,
  paymentStatus: 'unpaid',
  owedPaise: null,
  collectedPaise: null,
  ...overrides,
});

export const paymentHistoryItem = (
  overrides: Partial<PaymentHistoryItem> = {},
): PaymentHistoryItem => ({
  source: 'fare',
  fareShareId: 'share-1',
  rideId: 'ride-1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure: new Date('2026-12-22T02:15:00Z'),
  departureRaw: '2026-12-22T02:15:00+00:00',
  rideStatus: 'awaiting_settlement',
  direction: 'you_owe',
  counterpartyName: 'Dhruv Shah',
  amountPaise: 26805,
  status: 'unpaid',
  method: null,
  ...overrides,
});

export const meterPerson = (overrides: Partial<MeterPerson> = {}): MeterPerson => ({
  memberId: 'm-a',
  name: 'Asha Rao',
  photoUrl: null,
  state: 'on',
  isMe: false,
  isCreator: false,
  isCollector: false,
  isProposed: false,
  sharePaise: null,
  ...overrides,
});

export const meterDue = (overrides: Partial<MeterDue> = {}): MeterDue => ({
  id: 'due-1',
  direction: 'owed_to_you',
  name: 'Asha Rao',
  sharePaise: 3000,
  passedOnPaise: 0,
  status: 'unpaid',
  method: null,
  upiAvailable: false,
  ...overrides,
});

/** Chirag (creator, paying the driver), Asha and Bina in an auto, seen by `me`. */
export const meterRide = (
  me: 'm-c' | 'm-a' | 'm-b' = 'm-c',
  overrides: Partial<Omit<MeterRide, 'me' | 'collector'>> = {},
): MeterRide => {
  const people = (
    overrides.people ?? [
      meterPerson({ memberId: 'm-c', name: 'Chirag', isCreator: true, isCollector: true }),
      meterPerson(),
      meterPerson({ memberId: 'm-b', name: 'Bina' }),
    ]
  ).map((p) => ({ ...p, isMe: p.memberId === me }));
  const mine = people.find((p) => p.isMe);
  const collector = people.find((p) => p.isCollector);
  if (!mine || !collector) throw new Error('The fixture needs you and a collector');
  return {
    flow: 'meter',
    rideStatus: 'in_progress',
    canSwitch: false,
    version: 4,
    lastPaise: 0,
    previousPaise: 0,
    started: false,
    farePaise: null,
    heldPaise: 0,
    canCorrect: false,
    canUndo: false,
    proposalAccepted: false,
    stops: [],
    dues: [],
    ...overrides,
    people,
    me: mine,
    collector,
  };
};
