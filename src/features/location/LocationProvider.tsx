import { createContext, useContext, type ReactNode } from 'react';

import type { LocationRepository } from './locationRepository';

const RepositoryContext = createContext<LocationRepository | null>(null);

export function LocationRepositoryProvider({
  repository,
  children,
}: {
  /** Null while signed out. */
  repository: LocationRepository | null;
  children: ReactNode;
}) {
  return <RepositoryContext.Provider value={repository}>{children}</RepositoryContext.Provider>;
}

/** The repository, or null when none is provided (maps are then simply not shown). */
export function useLocationRepository(): LocationRepository | null {
  return useContext(RepositoryContext);
}
