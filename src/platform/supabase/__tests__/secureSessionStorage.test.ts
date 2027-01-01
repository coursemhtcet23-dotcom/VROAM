import { createChunkedSecureStorage, type SecureKeyValueStore } from '../secureSessionStorage';

const memoryStore = () => {
  const data = new Map<string, string>();
  const store: SecureKeyValueStore = {
    getItemAsync: async (key) => data.get(key) ?? null,
    setItemAsync: async (key, value) => {
      data.set(key, value);
    },
    deleteItemAsync: async (key) => {
      data.delete(key);
    },
  };
  return { data, store };
};

describe('createChunkedSecureStorage', () => {
  it('round-trips a value larger than one chunk', async () => {
    const { data, store } = memoryStore();
    const storage = createChunkedSecureStorage(store, 10);
    const session = 'x'.repeat(25);

    await storage.setItem('sb-auth', session);

    expect(data.get('sb-auth.chunks')).toBe('3');
    expect(await storage.getItem('sb-auth')).toBe(session);
  });

  it('removes stale chunks when a shorter value is stored', async () => {
    const { data, store } = memoryStore();
    const storage = createChunkedSecureStorage(store, 10);
    await storage.setItem('k', 'a'.repeat(30));
    await storage.setItem('k', 'b'.repeat(5));

    expect(await storage.getItem('k')).toBe('bbbbb');
    expect(data.has('k.1')).toBe(false);
    expect(data.has('k.2')).toBe(false);
  });

  it('clears every chunk on removeItem (sign-out)', async () => {
    const { data, store } = memoryStore();
    const storage = createChunkedSecureStorage(store, 4);
    await storage.setItem('k', 'abcdefghij');
    await storage.removeItem('k');

    expect(data.size).toBe(0);
    expect(await storage.getItem('k')).toBeNull();
  });

  it('treats a partially written value as no session', async () => {
    const { data, store } = memoryStore();
    const storage = createChunkedSecureStorage(store, 4);
    await storage.setItem('k', 'abcdefgh');
    data.delete('k.1');

    expect(await storage.getItem('k')).toBeNull();
  });

  it('rejects an invalid chunk size', () => {
    expect(() => createChunkedSecureStorage(memoryStore().store, 0)).toThrow();
  });
});
