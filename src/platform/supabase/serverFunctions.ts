import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

import type { ServerFunctionFailure } from '../backend';

/** Reads a functions.invoke error, with the function's own JSON answer where it sent one. */
export async function toServerFunctionFailure(error: unknown): Promise<ServerFunctionFailure> {
  if (error instanceof FunctionsFetchError) return { kind: 'network' };
  if (!(error instanceof FunctionsHttpError)) return { kind: 'other' };
  const response: unknown = error.context;
  if (!(response instanceof Response)) return { kind: 'http', status: null, body: null };
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (e.g. a gateway page): the status alone decides.
  }
  return { kind: 'http', status: response.status, body };
}
