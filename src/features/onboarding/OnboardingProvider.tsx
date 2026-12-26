import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type {
  OnboardingRepository,
  OnboardingSnapshot,
  RepositoryError,
  RepositoryResult,
  SetupDetailsInput,
} from './onboardingRepository';
import { deriveOnboardingStage, type OnboardingStage } from './onboardingStage';

export type OnboardingState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; error: RepositoryError }
  | { status: 'ready'; snapshot: OnboardingSnapshot; stage: OnboardingStage };

export interface OnboardingContextValue {
  state: OnboardingState;
  reload: () => Promise<void>;
  saveSetupDetails: (input: SetupDetailsInput) => Promise<RepositoryResult<null>>;
  savePhone: (phone: string) => Promise<RepositoryResult<null>>;
  saveUpiId: (upiId: string) => Promise<RepositoryResult<null>>;
  completeOnboarding: () => Promise<RepositoryResult<string>>;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export interface OnboardingProviderProps {
  /** Signed-in user's id, or null when signed out. */
  userId: string | null;
  repository: OnboardingRepository | null;
  children: ReactNode;
}

/** Loaded state tagged with the user it belongs to, so a new user never sees stale data. */
interface StoredState {
  userId: string;
  value: OnboardingState;
}

const toState = (result: RepositoryResult<OnboardingSnapshot>): OnboardingState =>
  result.ok
    ? { status: 'ready', snapshot: result.data, stage: deriveOnboardingStage(result.data) }
    : { status: 'error', error: result.error };

const SIGNED_OUT_ERROR: RepositoryError = {
  kind: 'sessionExpired',
  message: 'Please sign in again.',
};

export function OnboardingProvider({ userId, repository, children }: OnboardingProviderProps) {
  const [stored, setStored] = useState<StoredState | null>(null);
  const requestId = useRef(0);

  const fetchInto = useCallback(async (forUser: string, repo: OnboardingRepository) => {
    const current = ++requestId.current;
    const result = await repo.fetchSnapshot(forUser);
    // Ignore responses superseded by a newer request or a different user.
    if (current === requestId.current) setStored({ userId: forUser, value: toState(result) });
  }, []);

  useEffect(() => {
    if (userId && repository) void fetchInto(userId, repository);
  }, [userId, repository, fetchInto]);

  const state = useMemo<OnboardingState>(
    () =>
      !userId || !repository
        ? { status: 'idle' }
        : stored?.userId === userId
          ? stored.value
          : { status: 'loading' },
    [userId, repository, stored],
  );

  const reload = useCallback(async () => {
    if (!userId || !repository) return;
    setStored({ userId, value: { status: 'loading' } });
    await fetchInto(userId, repository);
  }, [userId, repository, fetchInto]);

  /** Re-reads server state after a successful write without showing a loading screen. */
  const withRefresh = useCallback(
    async <T,>(write: (repo: OnboardingRepository) => Promise<RepositoryResult<T>>) => {
      if (!userId || !repository) {
        return { ok: false, error: SIGNED_OUT_ERROR } satisfies RepositoryResult<T>;
      }
      const result = await write(repository);
      if (result.ok) await fetchInto(userId, repository);
      return result;
    },
    [userId, repository, fetchInto],
  );

  const value = useMemo<OnboardingContextValue>(
    () => ({
      state,
      reload,
      saveSetupDetails: (input) => withRefresh((repo) => repo.saveSetupDetails(input)),
      savePhone: (phone) => withRefresh((repo) => repo.savePhone(phone)),
      saveUpiId: (upiId) => withRefresh((repo) => repo.saveUpiId(upiId)),
      completeOnboarding: () => withRefresh((repo) => repo.completeOnboarding()),
    }),
    [state, reload, withRefresh],
  );

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingContextValue {
  const value = useContext(OnboardingContext);
  if (!value) throw new Error('useOnboarding must be used inside OnboardingProvider');
  return value;
}

export const OnboardingContextProvider = OnboardingContext.Provider;
