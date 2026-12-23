import { parsePushTap } from '../pushTap';

const id = '10000000-0000-4000-8000-000000000001';
const ride = '20000000-0000-4000-8000-000000000001';

describe('parsePushTap', () => {
  it('reads the ids the push-dispatch function sends', () => {
    expect(parsePushTap({ notificationId: id, type: 'payment_due', rideId: ride })).toEqual({
      notificationId: id,
      type: 'payment_due',
      rideId: ride,
    });
    expect(parsePushTap({ notificationId: id, type: 'membership_approved' })).toEqual({
      notificationId: id,
      type: 'membership_approved',
      rideId: null,
    });
  });

  it('reads a ride chat push, which has a ride and no notification (VROAM-21)', () => {
    expect(parsePushTap({ type: 'ride_chat', rideId: ride })).toEqual({
      notificationId: null,
      type: 'ride_chat',
      rideId: ride,
    });
  });

  it.each([
    { type: 'ride_chat' },
    { type: 'ride_chat', rideId: 'not-a-uuid' },
    { type: 'ride_chat', rideId: ride, notificationId: id },
    { type: 'ride_started', rideId: ride },
  ])('ignores a malformed ride chat or notification push %#', (data) => {
    expect(parsePushTap(data)).toBeNull();
  });

  it.each([
    null,
    'text',
    {},
    { notificationId: 'not-a-uuid', type: 'ride_started' },
    { notificationId: id, type: 'Ride Started!' },
    { notificationId: id, type: 'ride_started', rideId: 'vroam://elsewhere' },
    { notificationId: id, type: 'ride_started', rideId: 42 },
  ])('ignores malformed data %#', (data) => {
    expect(parsePushTap(data)).toBeNull();
  });
});
