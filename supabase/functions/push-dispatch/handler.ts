// push-dispatch request handling (VROAM-26), free of Supabase and Deno so it can be tested and
// moved to another platform as it is. The entry point (index.ts on Supabase) accepts only the
// database's own secret key, and passes a way to call database functions.
// Never logs device tokens, titles, messages or keys.
import {
  dispatch,
  type ClaimedDelivery,
  type DeliveryResult,
  type FetchLike,
  type PushStore,
  type SentDelivery,
} from './dispatch.ts';

/** Calls one of VROAM's database functions as the trusted server role. */
export interface DatabaseFunctions {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}

async function call<T>(
  database: DatabaseFunctions,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await database.rpc(fn, args);
  if (error) throw new Error(`${fn} failed (${error.code ?? 'unknown'})`);
  return data as T;
}

function storeFor(database: DatabaseFunctions): PushStore {
  return {
    claimDeliveries: (limit) =>
      call<ClaimedDelivery[]>(database, 'claim_push_deliveries', { p_limit: limit }),
    recordTickets: async (results: DeliveryResult[]) => {
      await call<number>(database, 'record_push_tickets', { p_results: results });
    },
    claimReceipts: (limit) =>
      call<SentDelivery[]>(database, 'claim_push_receipts', { p_limit: limit }),
    recordReceipts: async (results: DeliveryResult[]) => {
      await call<number>(database, 'record_push_receipts', { p_results: results });
    },
  };
}

export async function handlePushDispatch(
  req: Request,
  deps: {
    database: DatabaseFunctions;
    /** Only if Expo "enhanced push security" is turned on. */
    accessToken: string | undefined;
    fetch: FetchLike;
  },
): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  try {
    const summary = await dispatch({
      store: storeFor(deps.database),
      fetch: deps.fetch,
      accessToken: deps.accessToken,
    });
    return Response.json(summary);
  } catch (e) {
    // Only the function name and error code, never row data.
    console.error('push-dispatch run failed:', e instanceof Error ? e.message : 'unknown error');
    return Response.json({ error: 'dispatch_failed' }, { status: 500 });
  }
}
