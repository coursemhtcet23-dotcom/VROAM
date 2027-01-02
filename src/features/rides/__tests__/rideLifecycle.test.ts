import type { DatabaseFunctions } from '../../../platform/backend';
import { myJoinRequest, myRideMembership } from '../../../../jest/rideFixtures';
import {
  isBeforeStart,
  parseLobbyMember,
  parseMyRideMembership,
  peopleCount,
  seatState,
  startConfirmationCopy,
} from '../rideLifecycle';
import { createRidesRepository, toRideError } from '../ridesRepository';

const clientWith = (rpc: jest.Mock): DatabaseFunctions => ({ rpc });

const memberRow = {
  id: 'm1',
  display_name: 'Akanksha Iyer',
  photo_url: null,
  origin: 'Kandivali West',
  destination: 'NMIMS',
  is_creator: false,
  joined_at: '2026-12-21T10:05:00+00:00',
};

const membershipRow = {
  member_id: 'm1',
  status: 'removed',
  origin: 'Kandivali West',
  destination: 'NMIMS',
  joined_at: '2026-12-21T10:05:00+00:00',
  left_at: '2026-12-21T11:00:00+00:00',
  ride_origin: 'Borivali West',
  ride_destination: 'NMIMS',
  ride_departure_time: '2026-12-22T02:15:00+00:00',
  ride_status: 'open',
  creator_name: 'Dhruv Shah',
};

describe('isBeforeStart', () => {
  it('allows lobby changes only while open or full (locked)', () => {
    expect(isBeforeStart('open')).toBe(true);
    expect(isBeforeStart('locked')).toBe(true);
    for (const status of [
      'in_progress',
      'awaiting_settlement',
      'completed',
      'cancelled',
    ] as const) {
      expect(isBeforeStart(status)).toBe(false);
    }
  });
});

describe('seatState', () => {
  const left = myRideMembership({ status: 'cancelled' });
  const removed = myRideMembership({ status: 'removed' });
  const active = myRideMembership();

  it('shows a removal before anything else', () => {
    expect(seatState('open', myJoinRequest({ status: 'accepted' }), removed)).toBe('removed');
    expect(seatState('cancelled', myJoinRequest({ status: 'accepted' }), removed)).toBe('removed');
  });

  it('shows a cancelled ride to riders and to people who were waiting', () => {
    expect(seatState('cancelled', myJoinRequest({ status: 'accepted' }), active)).toBe(
      'rideCancelled',
    );
    expect(seatState('cancelled', myJoinRequest({ status: 'cancelled' }), null)).toBe(
      'rideCancelled',
    );
    // A declined requester was never waiting when the ride was cancelled.
    expect(seatState('cancelled', myJoinRequest({ status: 'rejected' }), null)).toBe('rejected');
    // Without the ride (no longer visible) the status comes from the caller's own seat.
    expect(
      seatState(null, null, myRideMembership({ ride: { ...active.ride, status: 'cancelled' } })),
    ).toBe('rideCancelled');
  });

  it('treats an accepted request whose seat was given up as left, and a new request as pending', () => {
    expect(seatState('open', myJoinRequest({ status: 'accepted' }), left)).toBe('left');
    expect(seatState('open', myJoinRequest({ status: 'pending' }), left)).toBe('pending');
  });

  it('tells a withdrawal from a request closed by the start', () => {
    expect(seatState('open', myJoinRequest({ status: 'cancelled' }), null)).toBe('withdrawn');
    expect(seatState('in_progress', myJoinRequest({ status: 'cancelled' }), null)).toBe('closed');
  });

  it('maps the remaining request states', () => {
    expect(seatState('open', null, null)).toBe('none');
    expect(seatState('open', myJoinRequest({ status: 'accepted' }), active)).toBe('accepted');
    expect(seatState('in_progress', myJoinRequest({ status: 'accepted' }), active)).toBe(
      'accepted',
    );
    expect(seatState('open', myJoinRequest({ status: 'rejected' }), null)).toBe('rejected');
  });
});

describe('startConfirmationCopy (Figma 2:50)', () => {
  it('names the seats that close and the people splitting the fare', () => {
    expect(startConfirmationCopy(4, 3)).toEqual({
      title: 'Start this ride with\n3 people?',
      description:
        '3 of 4 seats are filled. The 1 remaining seat will close, and the fare will be split among 3 people.',
    });
    expect(startConfirmationCopy(4, 2).description).toBe(
      '2 of 4 seats are filled. The 2 remaining seats will close, and the fare will be split among 2 people.',
    );
  });

  it('handles a full ride and a solo start', () => {
    expect(startConfirmationCopy(3, 3).description).toBe(
      'All 3 seats are filled. The fare will be split among 3 people.',
    );
    expect(startConfirmationCopy(2, 1).title).toBe('Start this ride with\n1 person?');
    expect(peopleCount(1)).toBe('1 person');
  });
});

describe('parsers', () => {
  it('reads a lobby member with public fields only', () => {
    expect(parseLobbyMember(memberRow)).toEqual({
      id: 'm1',
      name: 'Akanksha Iyer',
      photoUrl: null,
      origin: 'Kandivali West',
      destination: 'NMIMS',
      isCreator: false,
      joinedAt: new Date('2026-12-21T10:05:00+00:00'),
    });
    expect(parseLobbyMember({ ...memberRow, is_creator: 'no' })).toBeNull();
    expect(parseLobbyMember({ ...memberRow, joined_at: 'soon' })).toBeNull();
  });

  it('reads the caller’s own seat and rejects unknown statuses', () => {
    expect(parseMyRideMembership(membershipRow)).toMatchObject({
      memberId: 'm1',
      status: 'removed',
      leftAt: new Date('2026-12-21T11:00:00+00:00'),
      ride: { origin: 'Borivali West', status: 'open', creatorName: 'Dhruv Shah' },
    });
    expect(parseMyRideMembership({ ...membershipRow, status: 'left' })).toBeNull();
    expect(parseMyRideMembership({ ...membershipRow, ride_status: 'started' })).toBeNull();
  });
});

describe('lifecycle errors', () => {
  it('maps changelog 008 codes to messages', () => {
    expect(toRideError({ code: 'VRL01', message: '' }).kind).toBe('rideStarted');
    expect(toRideError({ code: 'VRL02', message: '' }).kind).toBe('creatorSeat');
    expect(toRideError({ code: 'VRL03', message: '' }).kind).toBe('notRider');
    expect(toRideError({ code: 'VRL04', message: '' }).kind).toBe('riderLeft');
    expect(toRideError({ code: 'VRQ11', message: '' })).toEqual({
      kind: 'removed',
      message: 'The host removed you from this ride, so you can’t request it again.',
    });
  });
});

describe('lifecycle repository', () => {
  it('calls one function per change and returns the persisted status', async () => {
    const rpc = jest.fn(async (fn: string) => ({
      data: {
        start_ride_with_meter: 'in_progress',
        leave_ride: 'cancelled',
        remove_ride_member: 'removed',
        cancel_ride: 'cancelled',
      }[fn],
      error: null,
    }));
    const repository = createRidesRepository(clientWith(rpc));

    expect(await repository.startRide('r1')).toEqual({ ok: true, data: 'in_progress' });
    expect(await repository.leaveRide('r1')).toEqual({ ok: true, data: 'cancelled' });
    expect(await repository.removeRideMember('m1')).toEqual({ ok: true, data: 'removed' });
    expect(await repository.cancelRide('r1')).toEqual({ ok: true, data: 'cancelled' });
    expect(rpc.mock.calls).toEqual([
      ['start_ride_with_meter', { p_ride_id: 'r1' }],
      ['leave_ride', { p_ride_id: 'r1' }],
      ['remove_ride_member', { p_member_id: 'm1' }],
      ['cancel_ride', { p_ride_id: 'r1' }],
    ]);
  });

  it('reports a refused change instead of success', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: null,
      error: { code: 'VRL01', message: 'This ride is already in_progress' },
    });
    const repository = createRidesRepository(clientWith(rpc));
    const result = await repository.leaveRide('r1');
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'rideStarted' }) });
  });

  it('never treats an unexpected status as success', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: 'open', error: null });
    const repository = createRidesRepository(clientWith(rpc));
    expect((await repository.startRide('r1')).ok).toBe(false);
    expect((await repository.cancelRide('r1')).ok).toBe(false);
  });

  it('reads the lobby and the caller’s seat, or null when there is none', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: [memberRow], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ ...memberRow, display_name: 7 }], error: null });
    const repository = createRidesRepository(clientWith(rpc));
    const lobby = await repository.listRideMembers('r1');
    expect(lobby.ok && lobby.data.map((m) => m.name)).toEqual(['Akanksha Iyer']);
    expect(await repository.getMyRideMembership('r1')).toEqual({ ok: true, data: null });
    expect((await repository.listRideMembers('r1')).ok).toBe(false);
  });
});
