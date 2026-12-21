import type { SupabaseClient } from '@supabase/supabase-js';

import { emptyDraft } from '../rideDraft';
import { noFilters } from '../rideFilters';
import {
  createRidesRepository,
  FEED_PAGE_SIZE,
  parseFeedRide,
  parseMyRide,
  parseRideDetail,
  toRideError,
} from '../ridesRepository';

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

const feedRow = {
  id: 'r1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00.123456+00:00',
  seats_limit: 4,
  ride_type: 'cab',
  split_method: 'equal',
  filled_seats: '2',
  creator_name: 'Dhruv Shah',
  creator_photo_url: null,
  is_creator: false,
  audience_names: ['Alpha'],
};

const detailRow = {
  ...feedRow,
  status: 'open',
  notes: 'Two bags',
  meeting_point: null,
  viewer_role: 'community',
  availability: 'open',
  joinable: true,
};

describe('discovery errors', () => {
  it.each([
    ['VRR11', 'notMember'],
    ['VRR12', 'filters'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });
});

describe('listCommunityRides', () => {
  const now = new Date(2026, 11, 21, 9, 0);

  it('sends filters and cursor without any user id', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [], error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      { search: '  Andheri ', day: 'tomorrow', rideType: 'auto', minSeats: 2 },
      { afterDeparture: '2026-12-22T02:15:00.123456+00:00', afterId: 'r0' },
      now,
    );

    expect(result).toEqual({ ok: true, data: { rides: [], nextCursor: null } });
    expect(rpc).toHaveBeenCalledWith('list_community_rides', {
      p_community_id: 'c1',
      p_search: 'Andheri',
      p_departure_from: new Date(2026, 11, 22).toISOString(),
      p_departure_before: new Date(2026, 11, 23).toISOString(),
      p_ride_type: 'auto',
      p_min_seats: 2,
      p_after_departure: '2026-12-22T02:15:00.123456+00:00',
      p_after_id: 'r0',
      p_limit: FEED_PAGE_SIZE,
    });
  });

  it('sends nulls when there are no filters', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [], error: null });
    await createRidesRepository(clientWith(rpc)).listCommunityRides('c1', noFilters, null, now);
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_search: null,
      p_departure_from: null,
      p_departure_before: null,
      p_ride_type: null,
      p_min_seats: null,
      p_after_departure: null,
      p_after_id: null,
    });
  });

  it('parses rides and returns a cursor with the raw departure only for a full page', async () => {
    const rows = Array.from({ length: FEED_PAGE_SIZE }, (_, i) => ({ ...feedRow, id: `r${i}` }));
    const rpc = jest.fn().mockResolvedValue({ data: rows, error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.data.rides[0]).toMatchObject({
      id: 'r0',
      filledSeats: 2,
      creatorName: 'Dhruv Shah',
      creatorPhotoUrl: null,
      isCreator: false,
      audienceNames: ['Alpha'],
    });
    expect(result.data.nextCursor).toEqual({
      afterDeparture: '2026-12-22T02:15:00.123456+00:00',
      afterId: `r${FEED_PAGE_SIZE - 1}`,
    });
  });

  it('fails the page instead of showing a malformed ride', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValue({ data: [feedRow, { ...feedRow, seats_limit: 'four' }], error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('maps a membership refusal', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR11', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: 'notMember' } });
  });
});

describe('getRide', () => {
  it('reads one visible ride with its joinability', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [detailRow], error: null });
    const result = await createRidesRepository(clientWith(rpc)).getRide('r1');

    expect(rpc).toHaveBeenCalledWith('get_ride', { p_ride_id: 'r1' });
    expect(result).toMatchObject({
      ok: true,
      data: {
        id: 'r1',
        notes: 'Two bags',
        meetingPoint: null,
        viewerRole: 'community',
        availability: 'open',
        joinable: true,
        isCreator: false,
      },
    });
  });

  it('marks the creator from the viewer role', () => {
    expect(
      parseRideDetail({ ...detailRow, viewer_role: 'creator', meeting_point: 'Gate 1' }),
    ).toMatchObject({ isCreator: true, meetingPoint: 'Gate 1' });
  });

  it.each([
    ['availability', { availability: 'maybe' }],
    ['viewer role', { viewer_role: 'admin' }],
    ['joinable', { joinable: 'yes' }],
    ['status', { status: 'unknown' }],
  ])('rejects an unknown %s', (_label, patch) => {
    expect(parseRideDetail({ ...detailRow, ...patch })).toBeNull();
  });

  it('accepts the legacy other ride type from the schema', () => {
    expect(parseFeedRide({ ...feedRow, ride_type: 'other' })?.rideType).toBe('other');
  });

  it('maps a hidden or missing ride to notFound', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR10', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).getRide('r1');
    expect(result).toMatchObject({ ok: false, error: { kind: 'notFound' } });
  });
});

describe('fares', () => {
  const fareRow = (overrides: Record<string, unknown> = {}) => ({
    member_id: 'm1',
    display_name: 'Dhruv Shah',
    photo_url: null,
    is_creator: true,
    is_viewer: true,
    share_position: 1,
    distance_hundredths: null,
    total_distance_hundredths: null,
    amount_paise: 68400,
    fare_paise: 68400,
    split_method: 'equal',
    calculation_version: 'fare-v1',
    finalized: false,
    ...overrides,
  });

  it.each([
    ['VRF01', 'fareAmount'],
    ['VRF02', 'fareNotReady'],
    ['VRF03', 'fareFinalized'],
    ['VRF04', 'distanceMissing'],
    ['VRF05', 'fareLocked'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });

  it('previews with the ride id and integer paise only', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [fareRow()], error: null });
    const result = await createRidesRepository(clientWith(rpc)).previewRideFare('r1', 68400);
    expect(rpc).toHaveBeenCalledWith('preview_ride_fare', { p_ride_id: 'r1', p_fare_paise: 68400 });
    expect(result).toMatchObject({ ok: true, data: { farePaise: 68400, finalized: false } });
  });

  it('refuses a preview for a different amount than asked', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [fareRow()], error: null });
    const result = await createRidesRepository(clientWith(rpc)).previewRideFare('r1', 70000);
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('finalizes and accepts the idempotent repeat', async () => {
    for (const status of ['finalized', 'already_finalized']) {
      const rpc = jest.fn().mockResolvedValue({ data: status, error: null });
      const result = await createRidesRepository(clientWith(rpc)).finalizeRideFare('r1', 68400);
      expect(rpc).toHaveBeenCalledWith('finalize_ride_fare', {
        p_ride_id: 'r1',
        p_fare_paise: 68400,
      });
      expect(result).toEqual({ ok: true, data: status });
    }
  });

  it('maps a missing-distance refusal', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRF04', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).finalizeRideFare('r1', 68400);
    expect(result).toMatchObject({ ok: false, error: { kind: 'distanceMissing' } });
  });

  it('reads the committed split, or null before the fare is entered', async () => {
    const empty = jest.fn().mockResolvedValue({ data: [], error: null });
    expect(await createRidesRepository(clientWith(empty)).getRideFare('r1')).toEqual({
      ok: true,
      data: null,
    });
    const stored = jest
      .fn()
      .mockResolvedValue({ data: [fareRow({ finalized: true })], error: null });
    expect(await createRidesRepository(clientWith(stored)).getRideFare('r1')).toMatchObject({
      ok: true,
      data: { finalized: true, shares: [{ amountPaise: 68400 }] },
    });
    expect(stored).toHaveBeenCalledWith('get_ride_fare', { p_ride_id: 'r1' });
  });

  it('never shows an unconfirmed or inconsistent split as committed', async () => {
    for (const data of [
      [fareRow({ finalized: false })],
      [fareRow({ finalized: true, amount_paise: 1 })],
    ]) {
      const rpc = jest.fn().mockResolvedValue({ data, error: null });
      expect(await createRidesRepository(clientWith(rpc)).getRideFare('r1')).toMatchObject({
        ok: false,
        error: { kind: 'unknown' },
      });
    }
  });
});
