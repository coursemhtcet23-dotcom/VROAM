import { parseLiveSignal } from '../liveSignals';

const RIDE = '3f2a9c10-0000-4000-8000-000000000001';
const COMMUNITY = '3f2a9c10-0000-4000-8000-000000000002';
const NOTE = '3f2a9c10-0000-4000-8000-000000000003';

describe('parseLiveSignal (VROAM-25)', () => {
  it('reads ids only and ignores anything malformed', () => {
    expect(parseLiveSignal('notification', { id: NOTE })).toEqual({
      kind: 'notification',
      id: NOTE,
    });
    expect(parseLiveSignal('ride', { rideId: RIDE })).toEqual({ kind: 'ride', rideId: RIDE });
    expect(parseLiveSignal('feed', { communityId: COMMUNITY })).toEqual({
      kind: 'feed',
      communityId: COMMUNITY,
    });
    expect(parseLiveSignal('message', { rideId: RIDE, seq: 4 })).toEqual({
      kind: 'chat',
      rideId: RIDE,
      seq: 4,
    });
    expect(parseLiveSignal('ride', { rideId: 'not-a-uuid' })).toBeNull();
    expect(parseLiveSignal('message', { rideId: RIDE, seq: 0 })).toBeNull();
    expect(parseLiveSignal('access', { rideId: RIDE, seq: 1 })).toBeNull();
    expect(parseLiveSignal('typing', { rideId: RIDE })).toBeNull();
    expect(parseLiveSignal('ride', null)).toBeNull();
  });
});
