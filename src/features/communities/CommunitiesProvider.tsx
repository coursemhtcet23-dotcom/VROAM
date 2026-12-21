import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type {
  CommunitiesRepository,
  Community,
  CommunityCursor,
  CommunityError,
  CommunityResult,
  MembershipStatus,
} from './communitiesRepository';

const RepositoryContext = createContext<CommunitiesRepository | null>(null);

export function CommunitiesRepositoryProvider({
  repository,
  children,
}: {
  /** Null while signed out; community screens only render when signed in. */
  repository: CommunitiesRepository | null;
  children: ReactNode;
}) {
  return <RepositoryContext.Provider value={repository}>{children}</RepositoryContext.Provider>;
}

function useCommunitiesRepository(): CommunitiesRepository {
  const repository = useContext(RepositoryContext);
  if (!repository) {
    throw new Error('Community screens require a signed-in CommunitiesRepositoryProvider');
  }
  return repository;
}

export type DirectoryState =
  | { status: 'loading' }
  | { status: 'error'; error: CommunityError }
  | {
      status: 'ready';
      communities: Community[];
      nextCursor: CommunityCursor | null;
      loadingMore: boolean;
      loadMoreError: CommunityError | null;
    };

/** Applies a server-confirmed status to one row, keeping the active count consistent. */
function withStatus(community: Community, status: MembershipStatus): Community {
  const wasActive = community.membershipStatus === 'active';
  const isActive = status === 'active';
  const delta = wasActive === isActive ? 0 : isActive ? 1 : -1;
  return {
    ...community,
    membershipStatus: status,
    activeMemberCount: Math.max(0, community.activeMemberCount + delta),
  };
}

/** Server state the membership errors reveal, so the list never shows a stale action. */
const statusFromError: Partial<Record<CommunityError['kind'], MembershipStatus>> = {
  rejected: 'rejected',
  removed: 'removed',
};

/** Paginated list of active communities with the user's membership state, plus join/leave. */
export function useCommunityDirectory() {
  const repository = useCommunitiesRepository();
  const [state, setState] = useState<DirectoryState>({ status: 'loading' });
  const requestId = useRef(0);

  const fetchFirstPage = useCallback(async () => {
    const current = ++requestId.current;
    const result = await repository.listCommunities(null);
    if (current !== requestId.current) return;
    setState(
      result.ok
        ? {
            status: 'ready',
            communities: result.data.communities,
            nextCursor: result.data.nextCursor,
            loadingMore: false,
            loadMoreError: null,
          }
        : { status: 'error', error: result.error },
    );
  }, [repository]);

  useEffect(() => {
    void fetchFirstPage();
  }, [fetchFirstPage]);

  const reload = useCallback(async () => {
    setState({ status: 'loading' });
    await fetchFirstPage();
  }, [fetchFirstPage]);

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || !state.nextCursor || state.loadingMore) return;
    const cursor = state.nextCursor;
    const current = requestId.current;
    setState({ ...state, loadingMore: true, loadMoreError: null });
    const result = await repository.listCommunities(cursor);
    if (current !== requestId.current) return; // A reload replaced the list meanwhile.
    setState((prev) => {
      if (prev.status !== 'ready') return prev;
      if (!result.ok) return { ...prev, loadingMore: false, loadMoreError: result.error };
      const known = new Set(prev.communities.map((c) => c.id));
      return {
        ...prev,
        communities: [
          ...prev.communities,
          ...result.data.communities.filter((c) => !known.has(c.id)),
        ],
        nextCursor: result.data.nextCursor,
        loadingMore: false,
        loadMoreError: null,
      };
    });
  }, [repository, state]);

  const updateRow = useCallback((id: string, update: (c: Community) => Community | null) => {
    setState((prev) =>
      prev.status !== 'ready'
        ? prev
        : {
            ...prev,
            communities: prev.communities.flatMap((c) => {
              if (c.id !== id) return [c];
              const next = update(c);
              return next ? [next] : [];
            }),
          },
    );
  }, []);

  const changeMembership = useCallback(
    async (
      id: string,
      action: (
        repo: CommunitiesRepository,
        id: string,
      ) => Promise<CommunityResult<MembershipStatus>>,
    ) => {
      const result = await action(repository, id);
      if (result.ok) {
        updateRow(id, (c) => withStatus(c, result.data));
      } else if (result.error.kind === 'unavailable') {
        updateRow(id, () => null);
      } else {
        const status = statusFromError[result.error.kind];
        if (status) updateRow(id, (c) => withStatus(c, status));
      }
      return result;
    },
    [repository, updateRow],
  );

  const join = useCallback(
    (id: string) => changeMembership(id, (repo, communityId) => repo.join(communityId)),
    [changeMembership],
  );
  const leave = useCallback(
    (id: string) => changeMembership(id, (repo, communityId) => repo.leave(communityId)),
    [changeMembership],
  );

  return { state, reload, loadMore, join, leave };
}

export type MyCommunitiesState =
  | { status: 'loading' }
  | { status: 'error'; error: CommunityError }
  | { status: 'ready'; communities: Community[] };

/** The user's active and pending communities (Home). Call `refresh` when the screen focuses. */
export function useMyCommunities() {
  const repository = useCommunitiesRepository();
  const [state, setState] = useState<MyCommunitiesState>({ status: 'loading' });
  const requestId = useRef(0);

  /** Re-reads without showing a spinner over data that is already on screen. */
  const refresh = useCallback(async () => {
    const current = ++requestId.current;
    const result = await repository.listMyCommunities();
    if (current !== requestId.current) return;
    setState(
      result.ok
        ? { status: 'ready', communities: result.data }
        : { status: 'error', error: result.error },
    );
  }, [repository]);

  const reload = useCallback(async () => {
    setState({ status: 'loading' });
    await refresh();
  }, [refresh]);

  return { state, refresh, reload };
}
