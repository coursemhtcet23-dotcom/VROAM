import {
  FunctionsFetchError,
  FunctionsHttpError,
  type SupabaseClient,
} from '@supabase/supabase-js';

import { createSupabaseBackend } from '../index';

const backendWith = (members: Record<string, unknown>) =>
  createSupabaseBackend({ auth: {}, ...members } as unknown as SupabaseClient);

describe('the Supabase backend', () => {
  it('calls database functions with their arguments and passes errors on', async () => {
    const error = { code: 'VRR10', message: 'x', hint: null };
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: [1], error: null, status: 200 })
      .mockResolvedValueOnce({ data: null, error });
    const backend = backendWith({ rpc });
    expect(await backend.rpc('list_my_rides', { p_limit: 5 })).toEqual({ data: [1], error: null });
    expect(rpc).toHaveBeenLastCalledWith('list_my_rides', { p_limit: 5 });
    expect(await backend.rpc('get_x')).toEqual({ data: null, error });
    expect(rpc).toHaveBeenLastCalledWith('get_x');
  });

  it('reads one row by key', async () => {
    const maybeSingle = jest.fn().mockResolvedValue({ data: { id: 'u1' }, error: null });
    const eq = jest.fn(() => ({ maybeSingle }));
    const select = jest.fn(() => ({ eq }));
    const from = jest.fn(() => ({ select }));
    const row = await backendWith({ from }).findOne('profiles', 'id', {
      column: 'id',
      value: 'u1',
    });
    expect(row).toEqual({ data: { id: 'u1' }, error: null });
    expect(from).toHaveBeenCalledWith('profiles');
    expect(select).toHaveBeenCalledWith('id');
    expect(eq).toHaveBeenCalledWith('id', 'u1');
  });

  it('calls server functions and explains failures', async () => {
    const invoke = jest
      .fn()
      .mockResolvedValueOnce({ data: { places: [] }, error: null })
      .mockResolvedValueOnce({ data: null, error: new FunctionsFetchError(new Error('x')) })
      .mockResolvedValueOnce({
        data: null,
        error: new FunctionsHttpError(new Response('{"error":"busy"}', { status: 429 })),
      })
      .mockResolvedValueOnce({
        data: null,
        error: new FunctionsHttpError(new Response('<html>', { status: 502 })),
      })
      .mockResolvedValueOnce({ data: null, error: new Error('x') });
    const { functions } = backendWith({ functions: { invoke } });
    expect(await functions.invoke('geo-search', { kind: 'search' })).toEqual({
      data: { places: [] },
      error: null,
    });
    expect(invoke).toHaveBeenCalledWith('geo-search', { body: { kind: 'search' } });
    const errors = [];
    for (let i = 0; i < 4; i += 1) errors.push((await functions.invoke('geo-search', {})).error);
    expect(errors).toEqual([
      { kind: 'network' },
      { kind: 'http', status: 429, body: { error: 'busy' } },
      { kind: 'http', status: 502, body: null },
      { kind: 'other' },
    ]);
  });
});
