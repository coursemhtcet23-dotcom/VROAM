import { firstNameOf, greetingFor } from '../greeting';
import { toRepositoryError } from '../onboardingRepository';
import { deriveOnboardingStage, readGoogleIdentity } from '../onboardingStage';

const profile = {
  id: 'u',
  displayName: 'Test User',
  profilePhotoUrl: null,
  onboardingCompletedAt: null,
};

describe('deriveOnboardingStage', () => {
  it('starts at profile setup when no profile exists', () => {
    expect(deriveOnboardingStage({ profile: null, privateDetails: null })).toBe('profile');
  });

  it('resumes at the UPI step after the profile was saved', () => {
    expect(deriveOnboardingStage({ profile, privateDetails: null })).toBe('payment');
  });

  it('is complete once the server recorded completion', () => {
    expect(
      deriveOnboardingStage({
        profile: { ...profile, onboardingCompletedAt: '2026-01-01T00:00:00Z' },
        privateDetails: null,
      }),
    ).toBe('complete');
  });
});

describe('toRepositoryError', () => {
  it.each([
    ['23505', 'phoneTaken'],
    ['23514', 'invalidInput'],
    ['23503', 'profileMissing'],
    ['P0002', 'profileMissing'],
    ['28000', 'sessionExpired'],
    ['PGRST301', 'sessionExpired'],
    ['42501', 'forbidden'],
    ['XX000', 'unknown'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRepositoryError({ code, message: 'db error' }).kind).toBe(kind);
  });

  it('recognises network failures', () => {
    expect(toRepositoryError({ code: '', message: 'TypeError: Network request failed' }).kind).toBe(
      'offline',
    );
  });
});

describe('readGoogleIdentity', () => {
  it('uses Google metadata only as prefill values', () => {
    expect(
      readGoogleIdentity({
        email: 'a@example.invalid',
        user_metadata: { name: ' Test User ', picture: 'https://example.invalid/p.png' },
      }),
    ).toEqual({
      email: 'a@example.invalid',
      fullName: 'Test User',
      avatarUrl: 'https://example.invalid/p.png',
    });
  });

  it('tolerates missing metadata', () => {
    expect(readGoogleIdentity({})).toEqual({ email: null, fullName: null, avatarUrl: null });
  });
});

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greetingFor(new Date(2026, 0, 1, 8))).toBe('Good Morning');
    expect(greetingFor(new Date(2026, 0, 1, 14))).toBe('Good Afternoon');
    expect(greetingFor(new Date(2026, 0, 1, 20))).toBe('Good Evening');
  });

  it('uses the first name', () => {
    expect(firstNameOf('  Test User ')).toBe('Test');
  });
});
