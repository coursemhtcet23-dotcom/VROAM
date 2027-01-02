import { historyRide } from '../../../../jest/rideFixtures';
import {
  historyStatus,
  historyTarget,
  parseHistoryRide,
  parsePaymentHistoryItem,
} from '../rideHistory';

const rideRow = (overrides: Record<string, unknown> = {}) => ({
  ride_id: 'ride-1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00+00:00',
  ride_status: 'awaiting_settlement',
  role: 'rider',
  seat_status: 'active',
  creator_name: 'Dhruv Shah',
  seats_limit: 4,
  filled_seats: 3,
  fare_paise: '68400',
  my_share_paise: '26805',
  payment_status: 'unpaid',
  owed_paise: null,
  collected_paise: null,
  ...overrides,
});

const creatorRow = (overrides: Record<string, unknown> = {}) =>
  rideRow({
    role: 'creator',
    my_share_paise: 23605,
    payment_status: null,
    owed_paise: 44795,
    collected_paise: 17990,
    ...overrides,
  });

const paymentRow = (overrides: Record<string, unknown> = {}) => ({
  fare_share_id: 'share-1',
  ride_id: 'ride-1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00+00:00',
  ride_status: 'awaiting_settlement',
  direction: 'you_owe',
  counterparty_name: 'Dhruv Shah',
  amount_paise: 26805,
  status: 'payer_reported',
  method: 'upi',
  reported_at: '2026-12-22T10:00:00Z',
  confirmed_at: null,
  source: 'fare',
  ...overrides,
});

describe('parseHistoryRide', () => {
  it('reads a rider’s share and a creator’s totals as integer paise', () => {
    expect(parseHistoryRide(rideRow())).toMatchObject({
      role: 'rider',
      farePaise: 68400,
      mySharePaise: 26805,
      paymentStatus: 'unpaid',
      departureRaw: '2026-12-22T02:15:00+00:00',
    });
    expect(parseHistoryRide(creatorRow())).toMatchObject({
      role: 'creator',
      owedPaise: 44795,
      collectedPaise: 17990,
      paymentStatus: null,
    });
  });

  it('reads a ride with no fare yet', () => {
    expect(
      parseHistoryRide(
        creatorRow({
          ride_status: 'open',
          fare_paise: null,
          my_share_paise: null,
          owed_paise: null,
          collected_paise: null,
        }),
      ),
    ).toMatchObject({ farePaise: null, owedPaise: null });
  });

  it.each([
    ['a share larger than the fare', rideRow({ my_share_paise: 70000 })],
    ['a share without a fare', rideRow({ fare_paise: null })],
    ['collected larger than owed', creatorRow({ collected_paise: 50000 })],
    ['rider totals for a rider', rideRow({ owed_paise: 100 })],
    ['a payment status for the creator', creatorRow({ payment_status: 'unpaid' })],
    ['fractional paise', rideRow({ my_share_paise: 268.05 })],
    ['an unknown role', rideRow({ role: 'driver' })],
    ['an unknown seat', rideRow({ seat_status: 'gone' })],
    ['a bad departure', rideRow({ departure_time: 'soon' })],
  ])('refuses %s', (_label, row) => {
    expect(parseHistoryRide(row)).toBeNull();
  });
});

describe('parsePaymentHistoryItem', () => {
  it('reads both directions', () => {
    expect(parsePaymentHistoryItem(paymentRow())).toMatchObject({
      direction: 'you_owe',
      amountPaise: 26805,
      status: 'payer_reported',
      method: 'upi',
    });
    expect(
      parsePaymentHistoryItem(
        paymentRow({ direction: 'owed_to_you', status: 'unpaid', method: null }),
      ),
    ).toMatchObject({ direction: 'owed_to_you', method: null });
  });

  it.each([
    ['an unknown direction', { direction: 'sideways' }],
    ['a missing amount', { amount_paise: null }],
    ['an unknown status', { status: 'paid' }],
    ['an unknown method', { method: 'card' }],
    ['an unknown source', { source: 'tip' }],
  ])('refuses %s', (_label, overrides) => {
    expect(parsePaymentHistoryItem(paymentRow(overrides))).toBeNull();
  });
});

describe('historyStatus and historyTarget', () => {
  it.each([
    [
      historyRide({ status: 'open', farePaise: null, mySharePaise: null, paymentStatus: null }),
      'Open',
      'RideDetail',
    ],
    [
      historyRide({
        seatStatus: 'cancelled',
        status: 'open',
        farePaise: null,
        mySharePaise: null,
        paymentStatus: null,
      }),
      'You left',
      'JoinRequest',
    ],
    [
      historyRide({
        seatStatus: 'removed',
        status: 'locked',
        farePaise: null,
        mySharePaise: null,
        paymentStatus: null,
      }),
      'Removed',
      'JoinRequest',
    ],
    [
      historyRide({
        status: 'cancelled',
        farePaise: null,
        mySharePaise: null,
        paymentStatus: null,
      }),
      'Cancelled',
      'JoinRequest',
    ],
    [historyRide(), 'Settling up', 'RidePayment'],
    [historyRide({ status: 'completed', paymentStatus: 'confirmed' }), 'Completed', 'RidePayment'],
    [
      historyRide({ role: 'creator', paymentStatus: null, owedPaise: 44795, collectedPaise: 0 }),
      'Settling up',
      'Settlement',
    ],
    [
      historyRide({
        role: 'creator',
        status: 'in_progress',
        farePaise: null,
        mySharePaise: null,
        paymentStatus: null,
      }),
      'Ride started',
      'RideDetail',
    ],
    [
      historyRide({
        role: 'creator',
        status: 'cancelled',
        farePaise: null,
        mySharePaise: null,
        paymentStatus: null,
      }),
      'Cancelled',
      'RideDetail',
    ],
  ])('labels and opens each kind of row (%#)', (ride, label, target) => {
    expect(historyStatus(ride).label).toBe(label);
    expect(historyTarget(ride)).toBe(target);
  });
});
