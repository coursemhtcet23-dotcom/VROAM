import type { Session as SupabaseSession, SupabaseClient } from '@supabase/supabase-js';

import { createSupabaseAuth, toSignedInUser } from '../auth';

const supabaseSession = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: '00000000-0000-4000-8000-00000000000a',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: { full_name: 'Test User', avatar_url: 'https://example.invalid/a.png' },
    created_at: '2026-01-01T00:00:00Z',
    email: 'test.user@example.invalid',
  },
} satisfies SupabaseSession;

const user = {
  id: '00000000-0000-4000-8000-00000000000a',
  email: 'test.user@example.invalid',
  fullName: 'Test User',
  avatarUrl: 'https://example.invalid/a.png',
};

const offline = { name: 'AuthRetryableFetchError', message: 'Network request failed' };

const authWith = (members: Record<string, unknown>) =>
  createSupabaseAuth({ auth: members } as unknown as SupabaseClient);

describe('toSignedInUser', () => {
  it('reads Google’s name and photo under either name', () => {
    expect(toSignedInUser(supabaseSession.user)).toEqual(user);
    expect(
      toSignedInUser({
        id: 'u1',
        email: 'a@example.invalid',
        user_metadata: { name: ' Test User ', picture: 'https://example.invalid/p.png' },
      }),
    ).toEqual({
      id: 'u1',
      email: 'a@example.invalid',
      fullName: 'Test User',
      avatarUrl: 'https://example.invalid/p.png',
    });
  });

  it('tolerates missing metadata', () => {
    expect(toSignedInUser({ id: 'u1' })).toEqual({
      id: 'u1',
      email: null,
      fullName: null,
      avatarUrl: null,
    });
  });
});

describe('Supabase sign-in', () => {
  it('restores a stored session, none, or an unusable one', async () => {
    const getSession = jest
      .fn()
      .mockResolvedValueOnce({ data: { session: supabaseSession }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthApiError' } });
    const auth = authWith({ getSession });
    expect(await auth.restoreSession()).toEqual({ session: { user }, expired: false });
    expect(await auth.restoreSession()).toEqual({ session: null, expired: false });
    expect(await auth.restoreSession()).toEqual({ session: null, expired: true });
  });

  it('follows session changes until stopped, and refreshes only when asked', () => {
    const unsubscribe = jest.fn();
    let emit: (event: string, session: SupabaseSession | null) => void = () => undefined;
    const members = {
      onAuthStateChange: jest.fn((callback: typeof emit) => {
        emit = callback;
        return { data: { subscription: { unsubscribe } } };
      }),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
    };
    const auth = authWith(members);
    const listener = jest.fn();
    const stop = auth.onSessionChange(listener);
    emit('SIGNED_IN', supabaseSession);
    emit('SIGNED_OUT', null);
    expect(listener.mock.calls).toEqual([[{ user }], [null]]);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    auth.setAutoRefresh(true);
    expect(members.startAutoRefresh).toHaveBeenCalledTimes(1);
    auth.setAutoRefresh(false);
    expect(members.stopAutoRefresh).toHaveBeenCalledTimes(1);
  });

  it('asks for Google’s page without letting Supabase open a browser itself', async () => {
    const signInWithOAuth = jest
      .fn()
      .mockResolvedValueOnce({ data: { url: 'https://g.example.invalid' }, error: null })
      .mockResolvedValueOnce({ data: { url: null }, error: offline })
      .mockResolvedValueOnce({ data: { url: null }, error: { name: 'AuthApiError', message: '' } })
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockRejectedValueOnce(new Error('boom'));
    const auth = authWith({ signInWithOAuth });
    const start = () => auth.startGoogleSignIn('vroam://auth/callback');
    expect(await start()).toEqual({ ok: true, url: 'https://g.example.invalid' });
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'vroam://auth/callback', skipBrowserRedirect: true },
    });
    expect(await start()).toEqual({ ok: false, reason: 'offline' });
    expect(await start()).toEqual({ ok: false, reason: 'providerUnavailable' });
    expect(await start()).toEqual({ ok: false, reason: 'offline' });
    expect(await start()).toEqual({ ok: false, reason: 'unknown' });
  });

  it('exchanges a code, and never reports success without a session', async () => {
    const exchangeCodeForSession = jest
      .fn()
      .mockResolvedValueOnce({ data: { session: supabaseSession }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: { message: 'invalid flow state' } })
      .mockResolvedValueOnce({ data: { session: null }, error: offline })
      .mockRejectedValueOnce(new Error('boom'))
      .mockRejectedValueOnce('boom');
    const auth = authWith({ exchangeCodeForSession });
    expect(await auth.finishSignIn('good')).toEqual({ ok: true });
    expect(exchangeCodeForSession).toHaveBeenCalledWith('good');
    expect(await auth.finishSignIn('x')).toEqual({ ok: false, reason: 'exchangeFailed' });
    expect(await auth.finishSignIn('x')).toEqual({ ok: false, reason: 'exchangeFailed' });
    expect(await auth.finishSignIn('x')).toEqual({ ok: false, reason: 'offline' });
    expect(await auth.finishSignIn('x')).toEqual({ ok: false, reason: 'exchangeFailed' });
    expect(await auth.finishSignIn('x')).toEqual({ ok: false, reason: 'unknown' });
  });

  it('signs out only this phone, and reports a returned or thrown failure', async () => {
    const signOut = jest
      .fn()
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: new Error('nope') })
      .mockRejectedValueOnce(new Error('Network request failed'));
    const auth = authWith({ signOut });
    expect(await auth.signOut()).toBe(true);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(await auth.signOut()).toBe(false);
    expect(await auth.signOut()).toBe(false);
  });
});
