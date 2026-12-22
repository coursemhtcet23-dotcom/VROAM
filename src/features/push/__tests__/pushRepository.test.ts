import type { SupabaseClient } from '@supabase/supabase-js';

import { createPushRepository, toPushError } from '../pushRepository';

const token = 'ExponentPushToken[test-token]';

function fakeClient(result: { data: unknown; error: { code: string; message: string } | null }) {
  const rpc = jest.fn().mockResolvedValue(result);
  // Test double: only rpc is used.
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('pushRepository', () => {
  it('registers this phone as an Android device', async () => {
    const { client, rpc } = fakeClient({ data: true, error: null });
    await expect(createPushRepository(client).register(token)).resolves.toEqual({
      ok: true,
      data: true,
    });
    expect(rpc).toHaveBeenCalledWith('register_my_push_device', {
      p_token: token,
      p_platform: 'android',
    });
  });

  it('turns push on or off and unregisters through the user functions', async () => {
    const { client, rpc } = fakeClient({ data: false, error: null });
    const repository = createPushRepository(client);
    await expect(repository.setEnabled(token, false)).resolves.toEqual({ ok: true, data: false });
    expect(rpc).toHaveBeenCalledWith('set_my_push_enabled', { p_token: token, p_enabled: false });
    await repository.unregister(token);
    expect(rpc).toHaveBeenCalledWith('unregister_my_push_device', { p_token: token });
  });

  it('maps database errors to messages', async () => {
    const { client } = fakeClient({ data: null, error: { code: 'VRT02', message: '' } });
    await expect(createPushRepository(client).setEnabled(token, true)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'notRegistered' },
    });
    expect(toPushError({ code: 'VRD05', message: '' }).kind).toBe('deletedAccount');
    expect(toPushError({ code: 'VRT01', message: '' }).kind).toBe('invalid');
    expect(toPushError({ code: '28000', message: '' }).kind).toBe('sessionExpired');
    expect(toPushError({ code: '', message: 'Network request failed' }).kind).toBe('offline');
    expect(toPushError({ code: 'XX000', message: '' }).kind).toBe('unknown');
  });

  it('treats an unexpected response as a failure', async () => {
    const { client } = fakeClient({ data: 'yes', error: null });
    await expect(createPushRepository(client).register(token)).resolves.toMatchObject({
      ok: false,
    });
  });
});
