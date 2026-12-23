import {
  FunctionsFetchError,
  FunctionsHttpError,
  type SupabaseClient,
} from '@supabase/supabase-js';

import {
  createLocationRepository,
  parseRideLocations,
  toFunctionError,
} from '../locationRepository';

const clientWith = (rpc: jest.Mock, invoke: jest.Mock = jest.fn()) =>
  ({ rpc, functions: { invoke } }) as unknown as SupabaseClient;

const httpError = (status: number, body: unknown) =>
  new FunctionsHttpError(new Response(JSON.stringify(body), { status }));

describe('createLocationRepository', () => {
  it('lists popular places from the database without calling the address search', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        {
          id: 'p1',
          name: 'VJTI Campus',
          address: 'Matunga, Mumbai',
          lat: 19.022978,
          lng: 72.856978,
        },
        { id: 'p2', name: 'Broken', address: null, lat: null, lng: 72 },
      ],
      error: null,
    });
    const invoke = jest.fn();
    const result = await createLocationRepository(clientWith(rpc, invoke)).listPopularPlaces();
    expect(rpc).toHaveBeenCalledWith('list_popular_places');
    expect(invoke).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      data: [
        {
          key: 'popular:p1',
          name: 'VJTI Campus',
          address: 'Matunga, Mumbai',
          point: { lat: 19.022978, lng: 72.856978 },
          source: 'popular',
        },
      ],
    });
  });

  it('searches and reverse-geocodes through the geo-search function', async () => {
    const invoke = jest
      .fn()
      .mockResolvedValueOnce({
        data: {
          places: [{ name: 'Andheri West', address: 'Mumbai', lat: 19.119674, lng: 72.846351 }],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { place: { name: 'Turner Road', address: 'Bandra', lat: 19.05, lng: 72.84 } },
        error: null,
      })
      .mockResolvedValueOnce({ data: { place: null }, error: null });
    const repository = createLocationRepository(clientWith(jest.fn(), invoke));

    const search = await repository.search('Andheri', { lat: 19, lng: 72.8 });
    expect(invoke).toHaveBeenNthCalledWith(1, 'geo-search', {
      body: { kind: 'search', text: 'Andheri', near: { lat: 19, lng: 72.8 } },
    });
    expect(search).toMatchObject({ ok: true, data: [{ name: 'Andheri West', source: 'search' }] });

    expect(await repository.reverse({ lat: 19.05, lng: 72.84 })).toEqual({
      ok: true,
      data: { name: 'Turner Road', address: 'Bandra' },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'geo-search', {
      body: { kind: 'reverse', point: { lat: 19.05, lng: 72.84 } },
    });
    expect(await repository.reverse({ lat: 0, lng: 0 })).toEqual({ ok: true, data: null });
  });

  it('reads the pins the database allows', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        {
          origin_lat: 19.2289,
          origin_lng: 72.857208,
          destination_lat: null,
          destination_lng: null,
          my_pickup_lat: null,
          my_pickup_lng: null,
          my_dropoff_lat: null,
          my_dropoff_lng: null,
        },
      ],
      error: null,
    });
    const result = await createLocationRepository(clientWith(rpc)).getRideLocations('r1');
    expect(rpc).toHaveBeenCalledWith('get_ride_locations', { p_ride_id: 'r1' });
    expect(result).toEqual({
      ok: true,
      data: { start: { lat: 19.2289, lng: 72.857208 }, end: null, myPickup: null, myDropoff: null },
    });
    expect(parseRideLocations(null)).toBeNull();
  });

  it('reads the riders the database shares, with only the coordinates it returns (VROAM-18)', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        {
          entry_id: 's1',
          display_name: 'Amy Das',
          seat_status: 'accepted',
          is_me: false,
          pickup: 'Malad',
          dropoff: 'Matunga',
          pickup_lat: 19.1868,
          pickup_lng: 72.8486,
          dropoff_lat: null,
          dropoff_lng: null,
        },
      ],
      error: null,
    });
    const result = await createLocationRepository(clientWith(rpc)).listRiderLocations('r1');
    expect(rpc).toHaveBeenCalledWith('list_ride_rider_locations', { p_ride_id: 'r1' });
    expect(result).toEqual({
      ok: true,
      data: [
        {
          entryId: 's1',
          name: 'Amy Das',
          status: 'accepted',
          isMe: false,
          pickup: 'Malad',
          dropoff: 'Matunga',
          pickupPoint: { lat: 19.1868, lng: 72.8486 },
          dropoffPoint: null,
        },
      ],
    });
  });

  it('rejects a malformed rider row instead of guessing', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [{ entry_id: 's1', display_name: 'Amy', seat_status: 'left', is_me: false }],
      error: null,
    });
    const result = await createLocationRepository(clientWith(rpc)).listRiderLocations('r1');
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('maps database errors', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: '28000', message: '' } });
    expect(await createLocationRepository(clientWith(rpc)).listPopularPlaces()).toMatchObject({
      ok: false,
      error: { kind: 'sessionExpired' },
    });
  });
});

describe('toFunctionError', () => {
  it.each([
    [httpError(429, { error: 'user_limit' }), 'userLimit'],
    [httpError(429, { error: 'daily_limit' }), 'dailyLimit'],
    [httpError(503, { error: 'busy' }), 'busy'],
    [httpError(502, { error: 'provider_error' }), 'provider'],
    [httpError(400, { error: 'invalid_request' }), 'provider'],
    [httpError(401, { msg: 'Invalid JWT' }), 'sessionExpired'],
    [new FunctionsHttpError(new Response('not json', { status: 500 })), 'provider'],
    [new FunctionsFetchError(new TypeError('Network request failed')), 'offline'],
    [new Error('boom'), 'unknown'],
  ])('maps %s to %s, with a fallback hint', async (error, kind) => {
    const result = await toFunctionError(error);
    expect(result.error.kind).toBe(kind);
    expect(result.error.message.length).toBeGreaterThan(0);
  });
});
