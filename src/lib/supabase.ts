import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

import { readClientEnv } from '../config/env';
import { createChunkedSecureStorage } from './secureSessionStorage';

let client: SupabaseClient | null = null;

/**
 * Lazily creates the single Supabase client. Uses only the publishable key; the
 * service-role key must never be present in the app. Throws a descriptive error when the
 * environment is not configured so the UI can show a setup message instead of crashing.
 */
export function getSupabaseClient(): SupabaseClient {
  if (client) return client;
  const env = readClientEnv();
  client = createClient(env.supabaseUrl, env.supabasePublishableKey, {
    auth: {
      storage: createChunkedSecureStorage(SecureStore),
      persistSession: true,
      autoRefreshToken: true,
      // Native apps receive OAuth results through the auth session / deep link, not a URL bar.
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  return client;
}
