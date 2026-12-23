import { createContext, useContext, type ReactNode } from 'react';

import type { ChatRepository } from './chatRepository';

const RepositoryContext = createContext<ChatRepository | null>(null);

export function ChatRepositoryProvider({
  repository,
  children,
}: {
  /** Null while signed out. */
  repository: ChatRepository | null;
  children: ReactNode;
}) {
  return <RepositoryContext.Provider value={repository}>{children}</RepositoryContext.Provider>;
}

/** The repository, or null when none is provided (the chat button is then not shown). */
export function useChatRepository(): ChatRepository | null {
  return useContext(RepositoryContext);
}
