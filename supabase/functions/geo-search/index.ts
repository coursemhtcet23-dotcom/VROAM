// geo-search Edge Function (VROAM-17). Deno entry; the logic is in geo.ts.
//
// Only signed-in VROAM users may call it: withSupabase in 'user' mode checks the caller's
// Supabase session JWT and refuses everything else with 401 before any work (keep
// verify_jwt on, the default). Each call reserves one request against VROAM's limits
// (public.reserve_geo_request, service_role only) before Geoapify is asked.
//
// Required secret: GEOAPIFY_API_KEY (set with `npx supabase secrets set`; never in the app
// or the repository). Never logs search text, coordinates, results or keys.
import { withSupabase } from 'npm:@supabase/server@1';

import { geoapifyProvider, handleGeoRequest, type ReserveOutcome } from './geo.ts';

type RpcClient = {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

type Ctx = { supabaseAdmin: RpcClient; userClaims: { id: string } | null };

const OUTCOMES: readonly ReserveOutcome[] = [
  'ok',
  'user_minute',
  'user_day',
  'global_rate',
  'global_day',
];

async function reserveFor(client: RpcClient, userId: string): Promise<ReserveOutcome> {
  const { data, error } = await client.rpc('reserve_geo_request', { p_user_id: userId });
  if (error) throw new Error(`reserve_geo_request failed (${error.code ?? 'unknown'})`);
  if (typeof data !== 'string' || !OUTCOMES.includes(data as ReserveOutcome)) {
    throw new Error('reserve_geo_request returned an unexpected value');
  }
  return data as ReserveOutcome;
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req: Request, ctx: Ctx) => {
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const userId = ctx.userClaims?.id;
    if (!userId) return Response.json({ error: 'not_signed_in' }, { status: 401 });
    const apiKey = Deno.env.get('GEOAPIFY_API_KEY');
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
        reserve: () => reserveFor(ctx.supabaseAdmin, userId),
        provider: geoapifyProvider(apiKey, (url, init) => fetch(url, init)),
      });
      return Response.json(result.body, { status: result.status });
    } catch (e) {
      // Only the error message (function name and code), never the request.
      console.error('geo-search failed:', e instanceof Error ? e.message : 'unknown error');
      return Response.json({ error: 'provider_error' }, { status: 502 });
    }
  }),
};
