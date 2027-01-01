import type { SignInFinish, SignInStart } from '../../../platform/backend';
import { completeSignInFromParams, signInWithGoogle } from '../googleSignIn';

const REDIRECT = 'vroam://auth/callback';
const AUTHORIZE = 'https://sign-in.example.invalid/authorize';

const makeAuth = () => ({
  startGoogleSignIn: jest.fn<Promise<SignInStart>, [string]>().mockResolvedValue({
    ok: true,
    url: AUTHORIZE,
  }),
  finishSignIn: jest.fn<Promise<SignInFinish>, [string]>().mockResolvedValue({ ok: true }),
});

describe('signInWithGoogle', () => {
  it('opens Google’s page in the auth session and exchanges the returned code', async () => {
    const auth = makeAuth();
    const openAuthSession = jest
      .fn()
      .mockResolvedValue({ type: 'success', url: `${REDIRECT}?code=good` });

    const result = await signInWithGoogle({ auth, openAuthSession, redirectUrl: REDIRECT });

    expect(auth.startGoogleSignIn).toHaveBeenCalledWith(REDIRECT);
    expect(openAuthSession).toHaveBeenCalledWith(AUTHORIZE, REDIRECT);
    expect(auth.finishSignIn).toHaveBeenCalledWith('good');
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
    expect(auth.finishSignIn).not.toHaveBeenCalled();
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
    const auth = makeAuth();
    auth.startGoogleSignIn.mockResolvedValue({ ok: false, reason: 'offline' });
    const result = await signInWithGoogle({
      auth,
      openAuthSession: jest.fn(),
      redirectUrl: REDIRECT,
    });
    expect(result).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('fails instead of succeeding when the exchange returns no session', async () => {
    const auth = makeAuth();
    auth.finishSignIn.mockResolvedValue({ ok: false, reason: 'exchangeFailed' });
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
    expect(auth.finishSignIn).toHaveBeenCalledTimes(1);
  });
});
