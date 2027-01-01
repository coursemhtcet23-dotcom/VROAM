export interface ClientEnv {
  supabaseUrl: string;
  supabasePublishableKey: string;
}

/**
 * Reads the client-safe environment. Only publishable values may live here;
 * the service-role key must never be bundled into the app.
 * Expo inlines EXPO_PUBLIC_* variables only for static `process.env.NAME` access.
 */
export function readClientEnv(
  source: Record<string, string | undefined> = {
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  },
): ClientEnv {
  const supabaseUrl = source.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const supabasePublishableKey = source.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error(
      'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Copy .env.example to .env.local.',
    );
  }
  return { supabaseUrl, supabasePublishableKey };
}
