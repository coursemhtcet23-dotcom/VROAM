import type { AuthState } from '../features/auth/AuthProvider';
import type { OnboardingState } from '../features/onboarding/OnboardingProvider';
import type { OnboardingStage } from '../features/onboarding/onboardingStage';

/**
 * Which navigation area is mounted. Only a real Supabase session (`signedIn`) can reach
 * `setup` or `main`; profile data alone never signs anyone in.
 */
export type RootArea =
  | { kind: 'loading' }
  | { kind: 'misconfigured' }
  | { kind: 'signedOut' }
  | { kind: 'accountError' }
  | { kind: 'setup'; resumeAt: Exclude<OnboardingStage, 'complete'> }
  | { kind: 'main' };

export function resolveRootArea(auth: AuthState, onboarding: OnboardingState): RootArea {
  switch (auth.status) {
    case 'initializing':
      return { kind: 'loading' };
    case 'misconfigured':
      return { kind: 'misconfigured' };
    case 'signedOut':
      return { kind: 'signedOut' };
    case 'signedIn':
      switch (onboarding.status) {
        case 'idle':
        case 'loading':
          return { kind: 'loading' };
        case 'error':
          return { kind: 'accountError' };
        case 'ready':
          return onboarding.stage === 'complete'
            ? { kind: 'main' }
            : { kind: 'setup', resumeAt: onboarding.stage };
      }
  }
}
