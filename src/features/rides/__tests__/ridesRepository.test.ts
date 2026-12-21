import type { SupabaseClient } from '@supabase/supabase-js';

import { emptyDraft } from '../rideDraft';
import { createRidesRepository, parseMyRide, toRideError } from '../ridesRepository';

const clientWith = (rpc: jest.Mock) => ({ rpc }) as unknown as SupabaseClient;

const draft = {
  ...emptyDraft(),
  communityIds: ['c1', 'c2'],
  audienceNames: ['Alpha', 'Beta'],
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure: new Date('2026-12-22T02:15:00.000Z'),
  meetingPoint: 'Gate 1',
};

const row = {
  id: 'r1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00+00:00',
  seats_limit: 4,
  ride_type: 'cab',
  split_method: 'equal',
  meeting_point: null,
  notes: null,
  status: 'open',
  filled_seats: 1,
  audience_names: ['Alpha'],
};

describe('toRideError', () => {
  it.each([
    ['VRR01', 'route'],
    ['VRR02', 'departure'],
    ['VRR03', 'seats'],
    ['VRR04', 'audience'],
    ['VRR05', 'splitMethod'],
    ['VRR06', 'rideType'],
    ['VRR07', 'details'],
    ['VRR10', 'notFound'],
    ['P0002', 'profileMissing'],
    ['28000', 'sessionExpired'],
    ['XX000', 'unknown'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });
});

describe('createRidesRepository', () => {
  it('sends the draft with the request key, the departure as a UTC instant, and no creator id', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: 'r1', error: null });
    const result = await createRidesRepository(clientWith(rpc)).createRide({
      requestKey: 'key-1',
      draft,
    });

    expect(result).toEqual({ ok: true, data: 'r1' });
    const [fn, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(fn).toBe('create_ride');
    expect(args).toEqual({
      p_client_request_id: 'key-1',
      p_origin: 'Borivali West',
      p_destination: 'NMIMS',
      p_departure_time: '2026-12-22T02:15:00.000Z',
      p_seats_limit: 4,
      p_ride_type: 'cab',
      p_split_method: 'equal',
      p_meeting_point: 'Gate 1',
      p_notes: '',
      p_community_ids: ['c1', 'c2'],
    });
    expect(Object.keys(args).some((k) => /creator|gender/.test(k))).toBe(false);
  });

  it('maps a rejected audience', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR04', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).createRide({
      requestKey: 'k',
      draft,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: 'audience' } });
  });

  it('reads back the persisted ride', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [row], error: null });
    const result = await createRidesRepository(clientWith(rpc)).getMyRide('r1');
    expect(rpc).toHaveBeenCalledWith('get_my_ride', { p_ride_id: 'r1' });
    expect(result).toMatchObject({
      ok: true,
      data: { id: 'r1', filledSeats: 1, meetingPoint: null, audienceNames: ['Alpha'] },
    });
    if (result.ok) expect(result.data.departure.toISOString()).toBe('2026-12-22T02:15:00.000Z');
  });
});

describe('parseMyRide', () => {
  it.each([
    ['a bad date', { departure_time: 'soon' }],
    ['an unknown status', { status: 'draft' }],
    ['non-string audience names', { audience_names: [1] }],
  ])('rejects %s', (_label, overrides) => {
    expect(parseMyRide({ ...row, ...overrides })).toBeNull();
  });
});
