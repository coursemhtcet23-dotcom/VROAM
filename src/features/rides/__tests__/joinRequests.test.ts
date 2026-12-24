import type { SupabaseClient } from '@supabase/supabase-js';

import {
  DROPOFF_PIN_MISSING,
  parseJoinOutcome,
  parseMyJoinRequest,
  parseRideRequest,
  PICKUP_PIN_MISSING,
  REQUEST_LABEL_MAX,
  validateJoinPlaces,
} from '../joinRequests';
import { createRidesRepository, toRideError } from '../ridesRepository';

const clientWith = (rpc: jest.Mock) => ({ rpc }) as unknown as SupabaseClient;
// Made-up points.
const PICKUP = { lat: 19.2041, lng: 72.8514 };
const DROPOFF = { lat: 19.0176, lng: 72.8562 };

const row = {
  id: 'q1',
  origin: 'Kandivali West',
  destination: 'NMIMS',
  status: 'pending',
  requested_at: '2026-12-21T10:00:00+00:00',
  responded_at: null,
};

describe('validateJoinPlaces', () => {
  const check = (
    from: string,
    to: string,
    p: typeof PICKUP | null = PICKUP,
    d: typeof DROPOFF | null = DROPOFF,
  ) => validateJoinPlaces(from, to, p, d);
  it('requires a pickup and a different drop-off within the length limit', () => {
    expect(check('Kandivali West', 'NMIMS')).toEqual({});
    expect(check('  ', 'NMIMS').origin).toBe(PICKUP_PIN_MISSING);
    expect(check('Kandivali', ' ').destination).toBe(DROPOFF_PIN_MISSING);
    expect(check('NMIMS', ' nmims ').destination).toMatch(/different/);
    expect(check('x'.repeat(REQUEST_LABEL_MAX + 1), 'NMIMS').origin).toMatch(/120/);
  });

  it('needs both places confirmed on the map: a typed name alone is not enough', () => {
    expect(check('Kandivali West', 'NMIMS', null, DROPOFF)).toEqual({ origin: PICKUP_PIN_MISSING });
    expect(check('Kandivali West', 'NMIMS', PICKUP, null)).toEqual({
      destination: DROPOFF_PIN_MISSING,
    });
    expect(check('Kandivali West', 'NMIMS', null, null)).toEqual({
      origin: PICKUP_PIN_MISSING,
      destination: DROPOFF_PIN_MISSING,
    });
  });
});

describe('parsers', () => {
  it('reads a request and rejects unknown statuses or bad dates', () => {
    expect(parseMyJoinRequest(row)).toMatchObject({
      id: 'q1',
      status: 'pending',
      respondedAt: null,
    });
    expect(parseMyJoinRequest({ ...row, status: 'withdrawn' })).toBeNull();
    expect(parseMyJoinRequest({ ...row, requested_at: 'soon' })).toBeNull();
  });

  it('reads an inbox row with the requester’s public name only', () => {
    expect(
      parseRideRequest({ ...row, requester_name: 'Akanksha Iyer', requester_photo_url: null }),
    ).toMatchObject({ requesterName: 'Akanksha Iyer', requesterPhotoUrl: null });
    expect(parseRideRequest(row)).toBeNull();
  });

  it('reads a join outcome, allowing a missing request id', () => {
    expect(parseJoinOutcome({ request_id: 'q1', status: 'pending' })).toEqual({
      requestId: 'q1',
      status: 'pending',
    });
    expect(parseJoinOutcome({ request_id: null, status: 'accepted' })).toEqual({
      requestId: null,
      status: 'accepted',
    });
    expect(parseJoinOutcome({ request_id: 1, status: 'pending' })).toBeNull();
  });
});

describe('join request errors', () => {
  it.each([
    ['VRQ01', 'joinLabels'],
    ['VRQ02', 'ownRide'],
    ['VRQ03', 'notOpen'],
    ['VRQ04', 'alreadyRider'],
    ['VRQ05', 'declined'],
    ['VRQ06', 'full'],
    ['VRQ07', 'withdrawn'],
    ['VRQ08', 'alreadyDecided'],
    ['VRQ09', 'ineligible'],
    ['VRQ10', 'requestNotFound'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });
});

describe('join request repository', () => {
  it('sends the request key, the requester’s labels and both pins, never a user id', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValue({ data: [{ request_id: 'q1', status: 'pending' }], error: null });
    const result = await createRidesRepository(clientWith(rpc)).requestToJoin({
      requestKey: 'key-1',
      rideId: 'r1',
      origin: 'Kandivali West',
      destination: 'NMIMS',
      originPoint: PICKUP,
      destinationPoint: DROPOFF,
    });
    expect(result).toEqual({ ok: true, data: { requestId: 'q1', status: 'pending' } });
    expect(rpc).toHaveBeenCalledWith('request_to_join_with_cab_notice', {
      p_client_request_id: 'key-1',
      p_ride_id: 'r1',
      p_origin: 'Kandivali West',
      p_destination: 'NMIMS',
      p_origin_lat: PICKUP.lat,
      p_origin_lng: PICKUP.lng,
      p_destination_lat: DROPOFF.lat,
      p_destination_lng: DROPOFF.lng,
      p_share_notice_shown: false,
      p_cab_notice_shown: false,
    });
  });

  it('reports a full ride without inventing a request', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRQ06', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).requestToJoin({
      requestKey: 'k',
      rideId: 'r1',
      origin: 'A',
      destination: 'B',
      originPoint: PICKUP,
      destinationPoint: DROPOFF,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: 'full' } });
  });

  it('returns the persisted status of withdrawals and decisions', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: 'cancelled', error: null })
      .mockResolvedValueOnce({ data: 'accepted', error: null })
      .mockResolvedValueOnce({ data: 'maybe', error: null });
    const repo = createRidesRepository(clientWith(rpc));
    expect(await repo.withdrawJoinRequest('q1')).toEqual({ ok: true, data: 'cancelled' });
    expect(rpc).toHaveBeenLastCalledWith('withdraw_join_request', { p_request_id: 'q1' });
    expect(await repo.respondToJoinRequest('q1', true)).toEqual({ ok: true, data: 'accepted' });
    expect(rpc).toHaveBeenLastCalledWith('respond_to_join_request', {
      p_request_id: 'q1',
      p_accept: true,
    });
    expect(await repo.respondToJoinRequest('q1', false)).toMatchObject({ ok: false });
  });

  it('reads the caller’s request, or null when there is none', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: [row], error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    const repo = createRidesRepository(clientWith(rpc));
    expect(await repo.getMyJoinRequest('r1')).toMatchObject({ ok: true, data: { id: 'q1' } });
    expect(await repo.getMyJoinRequest('r1')).toEqual({ ok: true, data: null });
  });

  it('fails the inbox instead of showing a malformed request', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        { ...row, requester_name: 'A' },
        { ...row, status: 'odd', requester_name: 'B' },
      ],
      error: null,
    });
    const result = await createRidesRepository(clientWith(rpc)).listRideRequests('r1');
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });
});
