import { useFocusEffect } from '@react-navigation/native';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

import type { AccountAccess } from './admin';
import type { AdminError, AdminRepository } from './adminRepository';

const RepositoryContext = createContext<AdminRepository | null>(null);

export function AdminRepositoryProvider({
  repository,
  children,
}: {
  /** Null while signed out; screens that use it only render when signed in. */
  repository: AdminRepository | null;
  children: ReactNode;
}) {
  return <RepositoryContext.Provider value={repository}>{children}</RepositoryContext.Provider>;
}

export function useAdminRepository(): AdminRepository {
  const repository = useContext(RepositoryContext);
  if (!repository) throw new Error('Admin screens require a signed-in AdminRepositoryProvider');
  return repository;
}

export type AccountAccessState =
  | { status: 'loading' }
  | { status: 'error'; error: AdminError }
  | { status: 'ready'; access: AccountAccess };

/**
 * The signed-in user's account status and staff role, re-read whenever the screen gains
 * focus. It only decides what to show: every admin function checks the role again.
 */
export function useAccountAccess() {
  const repository = useAdminRepository();
  const [state, setState] = useState<AccountAccessState>({ status: 'loading' });

  const load = useCallback(() => {
    let active = true;
    void repository.getMyAccess().then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { status: 'ready', access: result.data }
          : { status: 'error', error: result.error },
      );
    });
    return () => {
      active = false;
    };
  }, [repository]);

  useFocusEffect(load);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    load();
  }, [load]);

  return { state, retry };
}
