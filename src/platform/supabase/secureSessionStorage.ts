/**
 * Supabase session storage backed by the OS keychain/keystore (expo-secure-store).
 *
 * SecureStore values should stay under ~2 KB, and a Supabase session (access + refresh
 * token JSON) is often larger, so values are split into chunks stored under derived keys.
 */

export interface SecureKeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface SupabaseStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** Below SecureStore's 2048-byte guidance; session JSON is ASCII so chars ≈ bytes. */
export const DEFAULT_CHUNK_SIZE = 1800;

const countKey = (key: string) => `${key}.chunks`;
const chunkKey = (key: string, index: number) => `${key}.${index}`;

const readCount = async (store: SecureKeyValueStore, key: string): Promise<number> => {
  const raw = await store.getItemAsync(countKey(key));
  if (raw === null) return 0;
  const count = Number(raw);
  return Number.isInteger(count) && count >= 0 ? count : 0;
};

export function createChunkedSecureStorage(
  store: SecureKeyValueStore,
  chunkSize: number = DEFAULT_CHUNK_SIZE,
): SupabaseStorageAdapter {
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error('chunkSize must be a positive integer');
  }

  const deleteChunks = async (key: string, from: number, to: number) => {
    const deletions: Promise<void>[] = [];
    for (let i = from; i < to; i += 1) deletions.push(store.deleteItemAsync(chunkKey(key, i)));
    await Promise.all(deletions);
  };

  return {
    async getItem(key) {
      const count = await readCount(store, key);
      if (count === 0) return null;
      const parts = await Promise.all(
        Array.from({ length: count }, (_, i) => store.getItemAsync(chunkKey(key, i))),
      );
      // A missing chunk means an interrupted write: report no session rather than a
      // corrupted one, so Supabase treats the user as signed out.
      if (parts.some((part) => part === null)) return null;
      return parts.join('');
    },

    async setItem(key, value) {
      const previousCount = await readCount(store, key);
      const chunks: string[] = [];
      for (let i = 0; i < value.length; i += chunkSize) chunks.push(value.slice(i, i + chunkSize));
      if (chunks.length === 0) chunks.push('');

      await Promise.all(chunks.map((chunk, i) => store.setItemAsync(chunkKey(key, i), chunk)));
      await store.setItemAsync(countKey(key), String(chunks.length));
      if (previousCount > chunks.length) await deleteChunks(key, chunks.length, previousCount);
    },

    async removeItem(key) {
      const count = await readCount(store, key);
      await store.deleteItemAsync(countKey(key));
      await deleteChunks(key, 0, count);
    },
  };
}
