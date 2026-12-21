import { parseAuthCallbackUrl, readAuthCallbackParams } from '../oauthCallback';

describe('parseAuthCallbackUrl', () => {
  it('reads the PKCE code from the query string', () => {
    expect(parseAuthCallbackUrl('vroam://auth/callback?code=abc%20123')).toEqual({
      kind: 'code',
      code: 'abc 123',
    });
  });

  it('reads Expo Go style URLs', () => {
    expect(parseAuthCallbackUrl('exp://192.168.0.2:8081/--/auth/callback?code=xyz')).toEqual({
      kind: 'code',
      code: 'xyz',
    });
  });

  it('reads OAuth errors from the fragment', () => {
    expect(
      parseAuthCallbackUrl(
        'vroam://auth/callback#error=access_denied&error_description=User+denied',
      ),
    ).toEqual({ kind: 'error', error: 'access_denied', description: 'User denied' });
  });

  it('reports missing callback data', () => {
    expect(parseAuthCallbackUrl('vroam://auth/callback')).toEqual({ kind: 'missing' });
  });

  it('keeps malformed encodings instead of throwing', () => {
    expect(parseAuthCallbackUrl('vroam://auth/callback?code=%E0%A4%A')).toEqual({
      kind: 'code',
      code: '%E0%A4%A',
    });
  });
});

describe('readAuthCallbackParams', () => {
  it('prefers an error over a code', () => {
    expect(readAuthCallbackParams({ code: 'c', error: 'server_error' })).toEqual({
      kind: 'error',
      error: 'server_error',
    });
  });
});
