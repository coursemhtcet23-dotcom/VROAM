import { resolveNavigationPreview } from '../session';

describe('resolveNavigationPreview', () => {
  it('defaults to signed out', () => {
    expect(resolveNavigationPreview(undefined, true)).toBe('signedOut');
  });

  it('allows the signed-in layout preview only in development', () => {
    expect(resolveNavigationPreview('signedIn', true)).toBe('signedIn');
    expect(resolveNavigationPreview('signedIn', false)).toBe('signedOut');
  });

  it('ignores unknown values', () => {
    expect(resolveNavigationPreview('admin', true)).toBe('signedOut');
  });
});
