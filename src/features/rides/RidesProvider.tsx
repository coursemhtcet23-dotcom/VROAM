import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { emptyDraft, type RideDraft } from './rideDraft';
import type { RideResult, RidesRepository } from './ridesRepository';
import { newRequestKey } from './requestKey';

const RepositoryContext = createContext<RidesRepository | null>(null);

export function RidesRepositoryProvider({
  repository,
  children,
}: {
  /** Null while signed out; ride screens only render when signed in. */
  repository: RidesRepository | null;
  children: ReactNode;
}) {
  return <RepositoryContext.Provider value={repository}>{children}</RepositoryContext.Provider>;
}

export function useRidesRepository(): RidesRepository {
  const repository = useContext(RepositoryContext);
  if (!repository) throw new Error('Ride screens require a signed-in RidesRepositoryProvider');
  return repository;
}

export interface CreateRideContextValue {
  draft: RideDraft;
  update: (patch: Partial<RideDraft>) => void;
  /**
   * Posts the draft. Every call in this flow sends the same request key, so a retry after a
   * lost response returns the ride already created; calls made while one is in flight share
   * its result instead of sending a second request.
   */
  post: () => Promise<RideResult<string>>;
  posting: boolean;
}

const CreateRideContext = createContext<CreateRideContextValue | null>(null);

/** Holds one create-ride flow's draft and request key; unmounting discards both. */
export function CreateRideProvider({ children }: { children: ReactNode }) {
  const repository = useRidesRepository();
  const [draft, setDraft] = useState<RideDraft>(emptyDraft);
  const [requestKey] = useState(newRequestKey);
  const [posting, setPosting] = useState(false);
  const inFlight = useRef<Promise<RideResult<string>> | null>(null);

  const update = useCallback((patch: Partial<RideDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const post = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    setPosting(true);
    const request = repository.createRide({ requestKey, draft }).finally(() => {
      inFlight.current = null;
      setPosting(false);
    });
    inFlight.current = request;
    return request;
  }, [repository, requestKey, draft]);

  const value = useMemo(() => ({ draft, update, post, posting }), [draft, update, post, posting]);
  return <CreateRideContext.Provider value={value}>{children}</CreateRideContext.Provider>;
}

export function useCreateRide(): CreateRideContextValue {
  const value = useContext(CreateRideContext);
  if (!value) throw new Error('useCreateRide must be used inside CreateRideProvider');
  return value;
}
