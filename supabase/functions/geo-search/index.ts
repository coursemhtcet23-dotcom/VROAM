// geo-search Edge Function (VROAM-17): the Supabase entry point only. The request handling is
// in handler.ts and the search logic in geo.ts, both free of Supabase (VROAM-26).
//
// Only signed-in VROAM users may call it: withSupabase in 'user' mode checks the caller's
// Supabase session JWT and refuses everything else with 401 before any work (keep
// verify_jwt on, the default). Each call reserves one request against VROAM's limits
// (public.reserve_geo_request, service_role only) before Geoapify is asked.
//
// Required secret: GEOAPIFY_API_KEY (set with `npx supabase secrets set`; never in the app
// or the repository).
import { withSupabase } from 'npm:@supabase/server@1';

import { handleGeoSearch, type DatabaseFunctions } from './handler.ts';

type Ctx = { supabaseAdmin: DatabaseFunctions; userClaims: { id: string } | null };

export default {
  fetch: withSupabase({ auth: 'user' }, (req: Request, ctx: Ctx) =>
    handleGeoSearch(req, {
      userId: ctx.userClaims?.id ?? null,
      database: ctx.supabaseAdmin,
      apiKey: Deno.env.get('GEOAPIFY_API_KEY'),
      fetch: (url, init) => fetch(url, init),
    }),
  ),
};
