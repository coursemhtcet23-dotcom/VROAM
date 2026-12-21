import type { Session } from '@supabase/supabase-js';

import { completeSignInFromParams, signInWithGoogle, type GoogleSignInDeps } from '../googleSignIn';

const REDIRECT = 'vroam://auth/callback';
const AUTHORIZE = 'https://project.supabase.invalid/auth/v1/authorize?provider=google';
const fakeSession = { access_token: 't' } as unknown as Session;

type Auth = GoogleSignInDeps['auth'];

const makeAuth = (overrides: Partial<Record<keyof Auth, jest.Mock>> = {}) => {
  const auth = {
    signInWithOAuth: jest
      .fn()
      .mockResolvedValue({ data: { provider: 'google', url: AUTHORIZE }, error: null }),
    exchangeCodeForSession: jest
      .fn()
      .mockResolvedValue({ data: { session: fakeSession, user: {} }, error: null }),
    ...overrides,
  };
  return auth as unknown as Auth & typeof auth;
};

describe('signInWithGoogle', () => {
  it('requests Google OAuth without letting Supabase open a browser itself', async () => {
    const auth = makeAuth();
    const openAuthSession = jest
      .fn()
      .mockResolvedValue({ type: 'success', url: `${REDIRECT}?code=good` });

    const result = await signInWithGoogle({ auth, openAuthSession, redirectUrl: REDIRECT });

    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: REDIRECT, skipBrowserRedirect: true },
    });
    expect(openAuthSession).toHaveBeenCalledWith(AUTHORIZE, REDIRECT);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('good');
    expect(result).toEqual({ kind: 'completed' });
  });

  it('treats a closed browser as cancellation and exchanges nothing', async () => {
    const auth = makeAuth();
    const result = await signInWithGoogle({
      auth,
      openAuthSession: jest.fn().mockResolvedValue({ type: 'cancel' }),
      redirectUrl: REDIRECT,
    });
    expect(result).toEqual({ kind: 'cancelled' });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('reports denied permission from the provider redirect', async () => {
    const result = await signInWithGoogle({
      auth: makeAuth(),
      openAuthSession: jest
        .fn()
        .mockResolvedValue({ type: 'success', url: `${REDIRECT}?error=access_denied` }),
      redirectUrl: REDIRECT,
    });
    expect(result).toEqual({ kind: 'failed', reason: 'denied' });
  });

  it('reports missing callback data', async () => {
    const result = await signInWithGoogle({
      auth: makeAuth(),
      openAuthSession: jest.fn().mockResolvedValue({ type: 'success', url: REDIRECT }),
      redirectUrl: REDIRECT,
    });
    expect(result).toEqual({ kind: 'failed', reason: 'missingCallback' });
  });

  it('reports offline when the OAuth URL cannot be created', async () => {
    const auth = makeAuth({
      signInWithOAuth: jest.fn().mockResolvedValue({
        data: { provider: 'google', url: null },
        error: { name: 'AuthRetryableFetchError', message: 'Network request failed' },
      }),
    });
    const result = await signInWithGoogle({
      auth,
      openAuthSession: jest.fn(),
      redirectUrl: REDIRECT,
    });
    expect(result).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('fails instead of succeeding when the exchange returns no session', async () => {
    const auth = makeAuth({
      exchangeCodeForSession: jest.fn().mockResolvedValue({
        data: { session: null, user: null },
        error: { name: 'AuthApiError', message: 'invalid flow state' },
      }),
    });
    const result = await completeSignInFromParams(auth, { kind: 'code', code: 'expired' });
    expect(result).toEqual({ kind: 'failed', reason: 'exchangeFailed' });
  });

  it('shares one exchange when the same code arrives twice', async () => {
    const auth = makeAuth();
    const [first, second] = await Promise.all([
      completeSignInFromParams(auth, { kind: 'code', code: 'dup' }),
      completeSignInFromParams(auth, { kind: 'code', code: 'dup' }),
    ]);
    expect(first).toEqual({ kind: 'completed' });
    expect(second).toEqual({ kind: 'completed' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });
});
