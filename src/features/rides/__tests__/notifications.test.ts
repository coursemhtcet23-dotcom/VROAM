import { formatNotificationTime, notificationTarget, parseNotification } from '../notifications';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  type: 'payment_due',
  title: 'Amount due',
  message: 'You owe Dhruv Shah ₹268.05 for the ride to NMIMS.',
  entity_type: 'ride',
  entity_id: 'ride-1',
  ride_id: 'ride-1',
  read_at: null,
  created_at: '2026-12-22T09:55:00.123456+00:00',
  ...overrides,
});

describe('parseNotification', () => {
  it('keeps the exact created_at for the cursor', () => {
    expect(parseNotification(row())).toMatchObject({
      id: 'n1',
      rideId: 'ride-1',
      readAt: null,
      createdAtRaw: '2026-12-22T09:55:00.123456+00:00',
      createdAt: expect.any(Date),
    });
  });

  it('accepts a read notification and one without a ride link', () => {
    expect(
      parseNotification(row({ read_at: '2026-12-22T10:00:00Z', ride_id: null })),
    ).toMatchObject({ rideId: null, readAt: expect.any(Date) });
  });

  it.each([
    ['a missing id', { id: null }],
    ['a bad creation time', { created_at: 'yesterday' }],
    ['a bad read time', { read_at: 'soon' }],
    ['a non-text message', { message: 3 }],
    ['a non-text ride id', { ride_id: 7 }],
  ])('refuses %s', (_label, overrides) => {
    expect(parseNotification(row(overrides))).toBeNull();
  });
});

describe('notificationTarget', () => {
  it.each([
    ['join_request_received', 'RideRequests'],
    ['join_request_withdrawn', 'RideRequests'],
    ['join_request_accepted', 'JoinRequest'],
    ['join_request_rejected', 'JoinRequest'],
    ['join_request_closed', 'JoinRequest'],
    ['ride_member_removed', 'JoinRequest'],
    ['ride_cancelled', 'JoinRequest'],
    ['ride_member_left', 'RideLobby'],
    ['ride_started', 'RideDetail'],
    ['ride_completed', 'RideDetail'],
    ['fare_finalized', 'FareSplit'],
    ['payment_due', 'RidePayment'],
    ['payment_confirmed', 'RidePayment'],
    ['payment_disputed', 'RidePayment'],
    ['payment_reported', 'Settlement'],
    ['meter_due', 'MeterRide'],
    ['meter_asked', 'MeterRide'],
    ['meter_disputed', 'MeterRide'],
    ['something_new', 'RideDetail'],
  ])('opens %s on %s', (type, screen) => {
    expect(notificationTarget({ type, rideId: 'ride-1' })).toEqual({ screen, rideId: 'ride-1' });
  });

  it('has no link when the ride no longer exists', () => {
    expect(notificationTarget({ type: 'payment_due', rideId: null })).toBeNull();
  });

  it.each(['membership_approved', 'membership_rejected'])('opens communities for %s', (type) => {
    expect(notificationTarget({ type, rideId: null })).toEqual({ screen: 'Communities' });
  });
});

describe('formatNotificationTime', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  it.each([
    [new Date('2026-12-22T11:59:40Z'), 'Just now'],
    [new Date('2026-12-22T11:55:00Z'), '5 min ago'],
    [new Date('2026-12-22T09:00:00Z'), '3 h ago'],
    [new Date('2026-12-21T09:00:00Z'), 'Yesterday'],
  ])('formats %s as %s', (date, text) => {
    expect(formatNotificationTime(date, now)).toBe(text);
  });

  it('shows a date for older notifications', () => {
    expect(formatNotificationTime(new Date('2026-12-12T09:00:00Z'), now)).toMatch(/12/);
  });
});
