import type { OnboardingSnapshot } from './onboardingRepository';

/**
 * Where a signed-in user resumes onboarding.
 * - `profile`: no profile row yet (first sign-in, or the first save was interrupted).
 * - `payment`: profile saved but onboarding not finished; resume at the optional UPI step.
 * - `complete`: onboarding finished; go to Home.
 */
export type OnboardingStage = 'profile' | 'payment' | 'complete';

export function deriveOnboardingStage(snapshot: OnboardingSnapshot): OnboardingStage {
  if (!snapshot.profile) return 'profile';
  if (snapshot.profile.onboardingCompletedAt) return 'complete';
  return 'payment';
}

/** Google identity values used to prefill the profile form; never treated as verified data. */
export interface GoogleIdentity {
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
}

const readString = (source: Record<string, unknown>, key: string): string | null => {
  const value = source[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
};

export function readGoogleIdentity(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): GoogleIdentity {
  const metadata = user.user_metadata ?? {};
  return {
    email: user.email ?? null,
    fullName: readString(metadata, 'full_name') ?? readString(metadata, 'name'),
    avatarUrl: readString(metadata, 'avatar_url') ?? readString(metadata, 'picture'),
  };
}
