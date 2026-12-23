import {
  GEOAPIFY_AUTOCOMPLETE_URL,
  GEOAPIFY_REVERSE_URL,
  GLOBAL_RATE_RETRY_MS,
  geoapifyProvider,
  handleGeoRequest,
  parseGeoRequest,
  ProviderError,
  toPlace,
  type FetchLike,
  type GeoPlace,
  type GeoProvider,
  type ReserveOutcome,
} from '../geo';

const VJTI: GeoPlace = { name: 'VJTI', address: 'Matunga, Mumbai', lat: 19.022978, lng: 72.856978 };

function fakeProvider(overrides: Partial<GeoProvider> = {}) {
  const calls: string[] = [];
  const provider: GeoProvider = {
    autocomplete: jest.fn(async (text: string) => {
      calls.push(`search:${text}`);
      return [VJTI, VJTI, VJTI, VJTI, VJTI, VJTI];
    }),
    reverse: jest.fn(async () => {
      calls.push('reverse');
      return VJTI;
    }),
    ...overrides,
  };
  return { provider, calls };
}

const reserving = (...outcomes: ReserveOutcome[]) => {
  const queue = [...outcomes];
  return jest.fn(async () => queue.shift() ?? 'ok');
};

describe('parseGeoRequest', () => {
  it('accepts searches of 3-100 characters, collapsing whitespace, with an optional bias', () => {
    expect(parseGeoRequest({ kind: 'search', text: '  vj   ti ' })).toEqual({
      kind: 'search',
      text: 'vj ti',
      near: null,
    });
    expect(
      parseGeoRequest({ kind: 'search', text: 'Andheri', near: { lat: 19, lng: 72.8 } }),
    ).toEqual({ kind: 'search', text: 'Andheri', near: { lat: 19, lng: 72.8 } });
  });

  it('rejects short, long, missing or malformed requests', () => {
    for (const body of [
      null,
      'search',
      {},
      { kind: 'search' },
      { kind: 'search', text: 'ab' },
      { kind: 'search', text: '   a  ' },
      { kind: 'search', text: 'x'.repeat(101) },
      { kind: 'search', text: 'Andheri', near: { lat: 95, lng: 72 } },
      { kind: 'search', text: 'Andheri', near: { lat: 19 } },
      { kind: 'reverse' },
      { kind: 'reverse', point: { lat: 19, lng: 'x' } },
      { kind: 'reverse', point: { lat: Number.NaN, lng: 72 } },
      { kind: 'reverse', point: { lat: 19, lng: 181 } },
      { kind: 'route', text: 'Andheri' },
    ]) {
      expect(parseGeoRequest(body)).toBeNull();
    }
  });
});

describe('toPlace', () => {
  it('rounds coordinates to 6 decimals, clips long text and drops a duplicate address', () => {
    expect(toPlace({ name: 'VJTI', address: 'VJTI', lat: 19.0229781234, lng: 72.8569789 })).toEqual(
      {
        name: 'VJTI',
        address: null,
        lat: 19.022978,
        lng: 72.856979,
      },
    );
    const long = toPlace({ name: 'n'.repeat(200), address: 'a'.repeat(300), lat: 1, lng: 2 });
    expect(long?.name).toHaveLength(120);
    expect(long?.address).toHaveLength(200);
  });

  it('never invents a place without a name or a valid position', () => {
    expect(toPlace({ name: '', lat: 1, lng: 2 })).toBeNull();
    expect(toPlace({ name: 'X', lat: '19', lng: 72 })).toBeNull();
    expect(toPlace({ name: 'X', lat: 91, lng: 72 })).toBeNull();
  });
});

describe('handleGeoRequest', () => {
  it('reserves one request, then searches and returns at most five places', async () => {
    const { provider, calls } = fakeProvider();
    const reserve = reserving('ok');
    const result = await handleGeoRequest({
      body: { kind: 'search', text: 'VJTI' },
      reserve,
      provider,
    });
    expect(result).toEqual({ status: 200, body: { places: [VJTI, VJTI, VJTI, VJTI, VJTI] } });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['search:VJTI']);
  });

  it('looks up the address under the pin', async () => {
    const { provider } = fakeProvider();
    const result = await handleGeoRequest({
      body: { kind: 'reverse', point: { lat: 19.02, lng: 72.85 } },
      reserve: reserving('ok'),
      provider,
    });
    expect(result).toEqual({ status: 200, body: { place: VJTI } });
    expect(provider.reverse).toHaveBeenCalledWith({ lat: 19.02, lng: 72.85 });
  });

  it('refuses an invalid request without reserving or calling the provider', async () => {
    const { provider, calls } = fakeProvider();
    const reserve = reserving('ok');
    const result = await handleGeoRequest({
      body: { kind: 'search', text: 'ab' },
      reserve,
      provider,
    });
    expect(result).toEqual({ status: 400, body: { error: 'invalid_request' } });
    expect(reserve).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each([
    ['user_minute', 429, 'user_limit'],
    ['user_day', 429, 'user_limit'],
    ['global_day', 429, 'daily_limit'],
  ] as const)('stops at %s without calling the provider', async (outcome, status, error) => {
    const { provider, calls } = fakeProvider();
    const result = await handleGeoRequest({
      body: { kind: 'search', text: 'VJTI' },
      reserve: reserving(outcome),
      provider,
    });
    expect(result).toEqual({ status, body: { error } });
    expect(calls).toEqual([]);
  });

  it('waits and retries once at the overall per-second limit, then reports busy', async () => {
    const sleep = jest.fn(async () => undefined);
    const { provider, calls } = fakeProvider();
    const passes = await handleGeoRequest({
      body: { kind: 'search', text: 'VJTI' },
      reserve: reserving('global_rate', 'ok'),
      provider,
      sleep,
    });
    expect(passes.status).toBe(200);
    expect(sleep).toHaveBeenCalledWith(GLOBAL_RATE_RETRY_MS);

    const busy = await handleGeoRequest({
      body: { kind: 'search', text: 'VJTI' },
      reserve: reserving('global_rate', 'global_rate'),
      provider,
      sleep,
    });
    expect(busy).toEqual({ status: 503, body: { error: 'busy' } });
    expect(calls).toEqual(['search:VJTI']);
  });

  it('reports provider failures without inventing results', async () => {
    const failing = fakeProvider({
      autocomplete: async () => {
        throw new ProviderError(500);
      },
    }).provider;
    expect(
      await handleGeoRequest({
        body: { kind: 'search', text: 'VJTI' },
        reserve: reserving('ok'),
        provider: failing,
      }),
    ).toEqual({ status: 502, body: { error: 'provider_error' } });
    const limited = fakeProvider({
      reverse: async () => {
        throw new ProviderError(429);
      },
    }).provider;
    expect(
      await handleGeoRequest({
        body: { kind: 'reverse', point: { lat: 19, lng: 72 } },
        reserve: reserving('ok'),
        provider: limited,
      }),
    ).toEqual({ status: 503, body: { error: 'busy' } });
  });

  it('lets a reservation failure surface to the caller', async () => {
    const { provider } = fakeProvider();
    await expect(
      handleGeoRequest({
        body: { kind: 'search', text: 'VJTI' },
        reserve: async () => {
          throw new Error('reserve_geo_request failed (42501)');
        },
        provider,
      }),
    ).rejects.toThrow('reserve_geo_request failed');
  });
});

describe('geoapifyProvider', () => {
  const respond =
    (status: number, json: unknown): FetchLike =>
    async () => ({ ok: status >= 200 && status < 300, status, json: async () => json });

  it('searches in India near the given point and maps results', async () => {
    const urls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      urls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            { name: 'VJTI', formatted: 'VJTI, Matunga, Mumbai', lat: 19.022978, lon: 72.856978 },
            {
              address_line1: 'Turner Road',
              formatted: 'Turner Road, Bandra',
              lat: 19.05,
              lon: 72.84,
            },
            { name: 'No position' },
            'junk',
          ],
        }),
      };
    };
    const places = await geoapifyProvider('test-key', fetchFn).autocomplete('vjti', {
      lat: 19.02,
      lng: 72.85,
    });
    expect(places).toEqual([
      { name: 'VJTI', address: 'VJTI, Matunga, Mumbai', lat: 19.022978, lng: 72.856978 },
      { name: 'Turner Road', address: 'Turner Road, Bandra', lat: 19.05, lng: 72.84 },
    ]);
    const url = new URL(urls[0] ?? '');
    expect(`${url.origin}${url.pathname}`).toBe(GEOAPIFY_AUTOCOMPLETE_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      text: 'vjti',
      filter: 'countrycode:in',
      limit: '5',
      bias: 'proximity:72.85,19.02',
      format: 'json',
      lang: 'en',
      apiKey: 'test-key',
    });
  });

  it('reverse-geocodes one point', async () => {
    const urls: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      urls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            { name: 'Matunga East', formatted: 'Matunga East, Mumbai', lat: 19.018, lon: 72.8445 },
          ],
        }),
      };
    };
    expect(await geoapifyProvider('k', fetchFn).reverse({ lat: 19.018, lng: 72.8445 })).toEqual({
      name: 'Matunga East',
      address: 'Matunga East, Mumbai',
      lat: 19.018,
      lng: 72.8445,
    });
    expect((urls[0] ?? '').startsWith(`${GEOAPIFY_REVERSE_URL}?lat=19.018&lon=72.8445`)).toBe(true);
    expect(
      await geoapifyProvider('k', respond(200, { results: [] })).reverse({ lat: 0, lng: 0 }),
    ).toBeNull();
  });

  it('turns HTTP errors, bad JSON, network failures and timeouts into ProviderError', async () => {
    await expect(geoapifyProvider('k', respond(401, {})).autocomplete('abc', null)).rejects.toEqual(
      new ProviderError(401),
    );
    await expect(
      geoapifyProvider('k', respond(200, { features: [] })).autocomplete('abc', null),
    ).rejects.toBeInstanceOf(ProviderError);
    const network: FetchLike = async () => {
      throw new TypeError('fetch failed https://api.geoapify.com/?apiKey=k');
    };
    const error = await geoapifyProvider('k', network)
      .autocomplete('abc', null)
      .catch((e: unknown) => e);
    expect(error).toEqual(new ProviderError(null));
    expect(String((error as Error).message)).not.toContain('apiKey');

    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    await expect(geoapifyProvider('k', hanging, 10).reverse({ lat: 1, lng: 1 })).rejects.toEqual(
      new ProviderError(null),
    );
  });
});
