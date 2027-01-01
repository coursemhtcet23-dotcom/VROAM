import { readClientEnv } from '../env';

describe('readClientEnv', () => {
  it('returns trimmed values when both variables are set', () => {
    expect(
      readClientEnv({
        EXPO_PUBLIC_SUPABASE_URL: ' https://x.supabase.co ',
        EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'key',
      }),
    ).toEqual({ supabaseUrl: 'https://x.supabase.co', supabasePublishableKey: 'key' });
  });

  it('throws a clear error when a variable is missing', () => {
    expect(() => readClientEnv({ EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co' })).toThrow(
      /Missing EXPO_PUBLIC_SUPABASE_URL/,
    );
  });
});
