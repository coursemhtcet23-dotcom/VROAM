// geo-search request handling (VROAM-26), free of Supabase and Deno so it can be tested and
// moved to another platform as it is. The entry point (index.ts on Supabase) checks who is
// calling, and passes the user's id, a way to call database functions and the address key.
// Never logs search text, coordinates, results or keys.
import { geoapifyProvider, handleGeoRequest, type FetchLike, type ReserveOutcome } from './geo.ts';

/** Calls one of VROAM's database functions as the trusted server role. */
export interface DatabaseFunctions {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}

const OUTCOMES: readonly ReserveOutcome[] = [
  'ok',
  'user_minute',
  'user_day',
  'global_rate',
  'global_day',
];

async function reserveFor(database: DatabaseFunctions, userId: string): Promise<ReserveOutcome> {
  const { data, error } = await database.rpc('reserve_geo_request', { p_user_id: userId });
  if (error) throw new Error(`reserve_geo_request failed (${error.code ?? 'unknown'})`);
  if (typeof data !== 'string' || !OUTCOMES.includes(data as ReserveOutcome)) {
    throw new Error('reserve_geo_request returned an unexpected value');
  }
  return data as ReserveOutcome;
}

export async function handleGeoSearch(
  req: Request,
  deps: {
    /** The signed-in user's id, or null when the caller isn't signed in. */
    userId: string | null;
    database: DatabaseFunctions;
    apiKey: string | undefined;
    fetch: FetchLike;
  },
): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const { userId, database, apiKey } = deps;
  if (!userId) return Response.json({ error: 'not_signed_in' }, { status: 401 });
  if (!apiKey) {
    console.error('geo-search: GEOAPIFY_API_KEY is not set');
    return Response.json({ error: 'provider_error' }, { status: 502 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }
  try {
    const result = await handleGeoRequest({
      body,
      reserve: () => reserveFor(database, userId),
      provider: geoapifyProvider(apiKey, deps.fetch),
    });
    return Response.json(result.body, { status: result.status });
  } catch (e) {
    // Only the error message (function name and code), never the request.
    console.error('geo-search failed:', e instanceof Error ? e.message : 'unknown error');
    return Response.json({ error: 'provider_error' }, { status: 502 });
  }
}
