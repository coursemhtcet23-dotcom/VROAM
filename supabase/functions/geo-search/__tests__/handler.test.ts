import { handleGeoSearch } from '../handler';

const post = (body: string) => new Request('https://x.invalid', { method: 'POST', body });
const SEARCH = JSON.stringify({ kind: 'search', text: 'Andheri', near: null });

function setUp(reserve: { data: unknown; error: { code?: string } | null }) {
  const rpc = jest.fn().mockResolvedValue(reserve);
  const fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ results: [] }),
  });
  return { rpc, deps: { userId: 'u1', database: { rpc }, apiKey: 'made-up-key', fetch }, fetch };
}

const answer = async (response: Response) => ({
  status: response.status,
  body: await response.json(),
});

describe('handleGeoSearch (VROAM-26: no Supabase needed)', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('reserves a request for the caller, then asks the address provider', async () => {
    const { rpc, deps, fetch } = setUp({ data: 'ok', error: null });
    expect(await answer(await handleGeoSearch(post(SEARCH), deps))).toEqual({
      status: 200,
      body: { places: [] },
    });
    expect(rpc).toHaveBeenCalledWith('reserve_geo_request', { p_user_id: 'u1' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does no work for a wrong method, a signed-out caller, a missing key or bad JSON', async () => {
    const { rpc, deps, fetch } = setUp({ data: 'ok', error: null });
    expect((await handleGeoSearch(new Request('https://x.invalid'), deps)).status).toBe(405);
    expect(await answer(await handleGeoSearch(post(SEARCH), { ...deps, userId: null }))).toEqual({
      status: 401,
      body: { error: 'not_signed_in' },
    });
    expect(
      await answer(await handleGeoSearch(post(SEARCH), { ...deps, apiKey: undefined })),
    ).toEqual({ status: 502, body: { error: 'provider_error' } });
    expect(await answer(await handleGeoSearch(post('{'), deps))).toEqual({
      status: 400,
      body: { error: 'invalid_request' },
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks no provider when the limit check fails, and logs no search text', async () => {
    for (const reserve of [
      { data: null, error: { code: '42501' } },
      { data: 'surprise', error: null },
    ]) {
      const { deps, fetch } = setUp(reserve);
      expect((await handleGeoSearch(post(SEARCH), deps)).status).toBe(502);
      expect(fetch).not.toHaveBeenCalled();
    }
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Andheri');
  });
});
