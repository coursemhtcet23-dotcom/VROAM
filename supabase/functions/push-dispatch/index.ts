// push-dispatch Edge Function (VROAM-16): the Supabase entry point only. The request handling
// is in handler.ts and the sending logic in dispatch.ts, both free of Supabase (VROAM-26).
//
// Only the database may call it: withSupabase accepts just the project's secret key named
// "push_dispatch" on the apikey header (the key is kept in Supabase Vault and sent by
// public.request_push_dispatch). Every other call is refused with 401 before any work.
// Deploy with verify_jwt = false (supabase/config.toml), because the caller sends a secret
// key, not a user JWT.
//
// Optional secret: EXPO_ACCESS_TOKEN (only if Expo "enhanced push security" is turned on).
import { withSupabase } from 'npm:@supabase/server@1';

import { handlePushDispatch, type DatabaseFunctions } from './handler.ts';

export default {
  fetch: withSupabase(
    { auth: 'secret:push_dispatch' },
    (req: Request, ctx: { supabaseAdmin: DatabaseFunctions }) =>
      handlePushDispatch(req, {
        database: ctx.supabaseAdmin,
        accessToken: Deno.env.get('EXPO_ACCESS_TOKEN') || undefined,
        fetch: (url, init) => fetch(url, init),
      }),
  ),
};
