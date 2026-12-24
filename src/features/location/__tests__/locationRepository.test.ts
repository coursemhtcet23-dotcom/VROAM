import {
  FunctionsFetchError,
  FunctionsHttpError,
  type SupabaseClient,
} from '@supabase/supabase-js';

import {
  createLocationRepository,
  parseCabLocations,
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

  describe('getCabLocations (VROAM-22)', () => {
    const rideRow = {
      place_kind: 'ride',
      entry_id: 'r1',
      display_name: null,
      pickup: 'Borivali East',
      dropoff: 'VJTI Campus',
      pickup_lat: 19.2289,
      pickup_lng: 72.857208,
      dropoff_lat: 19.022978,
      dropoff_lng: 72.856978,
    };
    const riderRow = {
      place_kind: 'rider',
      entry_id: 's1',
      display_name: 'Amy Das',
      pickup: 'Malad',
      dropoff: 'Matunga',
      pickup_lat: 19.1868,
      pickup_lng: 72.8486,
      dropoff_lat: null,
      dropoff_lng: null,
    };

    it('reads the ride’s places and accepted riders with only the points the database shares', async () => {
      const rpc = jest.fn().mockResolvedValue({ data: [rideRow, riderRow], error: null });
      const result = await createLocationRepository(clientWith(rpc)).getCabLocations('r1');
      expect(rpc).toHaveBeenCalledWith('get_ride_cab_locations', { p_ride_id: 'r1' });
      expect(result).toEqual({
        ok: true,
        data: {
          start: { name: 'Borivali East', point: { lat: 19.2289, lng: 72.857208 } },
          end: { name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } },
          riders: [
            {
              entryId: 's1',
              name: 'Amy Das',
              pickup: { name: 'Malad', point: { lat: 19.1868, lng: 72.8486 } },
              dropoff: { name: 'Matunga', point: null },
            },
          ],
        },
      });
    });

    it('keeps a ride without pins by name only', () => {
      expect(
        parseCabLocations([
          { ...rideRow, pickup_lat: null, pickup_lng: null, dropoff_lat: null, dropoff_lng: null },
        ]),
      ).toEqual({
        start: { name: 'Borivali East', point: null },
        end: { name: 'VJTI Campus', point: null },
        riders: [],
      });
    });

    it('returns null when the database returns no rows (not the creator, or the ride’s status)', async () => {
      const rpc = jest.fn().mockResolvedValue({ data: [], error: null });
      expect(await createLocationRepository(clientWith(rpc)).getCabLocations('r1')).toEqual({
        ok: true,
        data: null,
      });
    });

    it('rejects rows in the wrong shape or order instead of guessing', async () => {
      for (const data of [
        null,
        [riderRow],
        [riderRow, rideRow],
        [rideRow, { ...riderRow, display_name: null }],
        [rideRow, { ...riderRow, place_kind: 'pending' }],
      ]) {
        const rpc = jest.fn().mockResolvedValue({ data, error: null });
        expect(await createLocationRepository(clientWith(rpc)).getCabLocations('r1')).toMatchObject(
          { ok: false, error: { kind: 'unknown' } },
        );
      }
    });

    it('maps offline and signed-out errors', async () => {
      const offline = jest.fn().mockResolvedValue({
        data: null,
        error: { code: '', message: 'TypeError: Network request failed' },
      });
      expect(
        await createLocationRepository(clientWith(offline)).getCabLocations('r1'),
      ).toMatchObject({
        ok: false,
        error: { kind: 'offline' },
      });
      const signedOut = jest
        .fn()
        .mockResolvedValue({ data: null, error: { code: '28000', message: '' } });
      expect(
        await createLocationRepository(clientWith(signedOut)).getCabLocations('r1'),
      ).toMatchObject({
        ok: false,
        error: { kind: 'sessionExpired' },
      });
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
