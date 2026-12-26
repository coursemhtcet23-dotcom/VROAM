import type { OnboardingSnapshot } from './onboardingRepository';

/**
 * Where a signed-in user resumes onboarding.
 * - `profile`: setup isn't finished. Profile setup opens with anything already saved filled in
 *   (VROAM-25: one screen for name, phone number and UPI ID; the UPI step was merged into it).
 * - `complete`: onboarding finished; go to Home.
 */
export type OnboardingStage = 'profile' | 'complete';

export function deriveOnboardingStage(snapshot: OnboardingSnapshot): OnboardingStage {
  return snapshot.profile?.onboardingCompletedAt ? 'complete' : 'profile';
}

/**
 * Whether both required contact details are saved (VROAM-25). Accounts set up earlier may
 * lack them; they are asked before creating a ride or requesting a seat. Format-checked only,
 * never verified.
 */
export function hasContactDetails(snapshot: OnboardingSnapshot): boolean {
  return Boolean(snapshot.privateDetails?.phone && snapshot.privateDetails.upiId);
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
