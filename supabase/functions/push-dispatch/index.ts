// push-dispatch Edge Function (VROAM-16). Deno entry; the logic is in dispatch.ts.
//
// Only the database may call it: withSupabase accepts just the project's secret key named
// "push_dispatch" on the apikey header (the key is kept in Supabase Vault and sent by
// public.request_push_dispatch). Every other call is refused with 401 before any work.
// Deploy with verify_jwt = false (supabase/config.toml), because the caller sends a secret
// key, not a user JWT.
//
// Optional secret: EXPO_ACCESS_TOKEN (only if Expo "enhanced push security" is turned on).
// Never logs device tokens, titles, messages or keys.
import { withSupabase } from 'npm:@supabase/server@1';

import {
  dispatch,
  type ClaimedDelivery,
  type DeliveryResult,
  type PushStore,
  type SentDelivery,
} from './dispatch.ts';

type RpcClient = {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

async function call<T>(client: RpcClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed (${error.code ?? 'unknown'})`);
  return data as T;
}

function storeFor(client: RpcClient): PushStore {
  return {
    claimDeliveries: (limit) =>
      call<ClaimedDelivery[]>(client, 'claim_push_deliveries', { p_limit: limit }),
    recordTickets: async (results: DeliveryResult[]) => {
      await call<number>(client, 'record_push_tickets', { p_results: results });
    },
    claimReceipts: (limit) =>
      call<SentDelivery[]>(client, 'claim_push_receipts', { p_limit: limit }),
    recordReceipts: async (results: DeliveryResult[]) => {
      await call<number>(client, 'record_push_receipts', { p_results: results });
    },
  };
}

export default {
  fetch: withSupabase(
    { auth: 'secret:push_dispatch' },
    async (req: Request, ctx: { supabaseAdmin: RpcClient }) => {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      try {
        const summary = await dispatch({
          store: storeFor(ctx.supabaseAdmin),
          fetch: (url, init) => fetch(url, init),
          accessToken: Deno.env.get('EXPO_ACCESS_TOKEN') || undefined,
        });
        return Response.json(summary);
      } catch (e) {
        // Only the function name and error code, never row data.
        console.error(
          'push-dispatch run failed:',
          e instanceof Error ? e.message : 'unknown error',
        );
        return Response.json({ error: 'dispatch_failed' }, { status: 500 });
      }
    },
  ),
};
