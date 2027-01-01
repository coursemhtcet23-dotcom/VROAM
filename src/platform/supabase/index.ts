import type { SupabaseClient } from '@supabase/supabase-js';

import type { Backend, BackendError, BackendResult } from '../backend';
import { createSupabaseAuth } from './auth';
import { getSupabaseClient } from './client';
import { toServerFunctionFailure } from './serverFunctions';
import { listenOnUserChannel } from './userChannel';

/** VROAM's backend interface on top of Supabase. */
export function createSupabaseBackend(client: SupabaseClient): Backend {
  return {
    auth: createSupabaseAuth(client),
    async rpc(name, args): Promise<BackendResult> {
      const { data, error } = await (args === undefined
        ? client.rpc(name)
        : client.rpc(name, args));
      return { data, error };
    },
    async findOne<Row>(
      table: string,
      columns: string,
      key: { column: string; value: string },
    ): Promise<BackendResult<Row | null>> {
      const { data, error }: { data: Row | null; error: BackendError | null } = await client
        .from(table)
        .select(columns)
        .eq(key.column, key.value)
        .maybeSingle<Row>();
      return { data, error };
    },
    functions: {
      async invoke(name, body) {
        const { data, error } = await client.functions.invoke(name, { body });
        return { data, error: error ? await toServerFunctionFailure(error) : null };
      },
    },
    listenToUser: (userId, listener) => listenOnUserChannel(client, userId, listener),
  };
}

let backend: Backend | null = null;

/** The app's single Supabase backend. Throws when the build has no Supabase settings. */
export function getSupabaseBackend(): Backend {
  backend ??= createSupabaseBackend(getSupabaseClient());
  return backend;
}
