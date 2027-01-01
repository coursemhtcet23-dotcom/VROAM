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
