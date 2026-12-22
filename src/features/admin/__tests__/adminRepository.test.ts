import type { SupabaseClient } from '@supabase/supabase-js';

import { createAdminRepository, toAdminError } from '../adminRepository';

const clientWith = (rpc: jest.Mock) => ({ rpc }) as unknown as SupabaseClient;
const ok = (data: unknown) => jest.fn().mockResolvedValue({ data, error: null });
const failing = (code: string) =>
  jest.fn().mockResolvedValue({ data: null, error: { code, message: 'x', details: '', hint: '' } });

const actionRow = (i: number) => ({
  action_id: `a${i}`,
  admin_user_id: 'u9',
  admin_name: 'Ana',
  action_type: 'user_status_changed',
  target_type: 'user',
  target_id: 'u1',
  target_label: 'Bob',
  reason: 'No-shows',
  metadata: { from: 'active', to: 'suspended' },
  created_at: `2026-12-22T09:00:00.12345${i % 10}+00:00`,
});

describe('toAdminError', () => {
  it.each([
    ['VRA01', 'notAuthorized'],
    ['VRA02', 'notFound'],
    ['VRA03', 'invalid'],
    ['VRA04', 'stateChanged'],
    ['VRA05', 'protectedAccount'],
    ['VRA06', 'duplicateName'],
    ['VRU02', 'otherAccountRestricted'],
    ['42501', 'forbidden'],
    ['28000', 'sessionExpired'],
    ['XX000', 'unknown'],
  ])('maps %s to %s', (code, kind) => {
    expect(toAdminError({ code, message: '' }).kind).toBe(kind);
  });
});

describe('createAdminRepository', () => {
  it('reads the caller’s own access', async () => {
    const rpc = ok([{ account_status: 'active', staff_role: 'admin' }]);
    expect(await createAdminRepository(clientWith(rpc)).getMyAccess()).toEqual({
      ok: true,
      data: { accountStatus: 'active', staffRole: 'admin' },
    });
    expect(rpc).toHaveBeenCalledWith('get_my_account_access');
    expect((await createAdminRepository(clientWith(ok([]))).getMyAccess()).ok).toBe(false);
  });

  it('pages the audit log with the exact last created_at and id', async () => {
    const full = ok(Array.from({ length: 20 }, (_, i) => actionRow(i)));
    const page = await createAdminRepository(clientWith(full)).listActions(null);
    expect(full).toHaveBeenCalledWith('admin_list_actions', {
      p_target_type: null,
      p_target_id: null,
      p_before_created_at: null,
      p_before_id: null,
      p_limit: 20,
    });
    expect(page).toMatchObject({
      ok: true,
      data: {
        nextCursor: { beforeCreatedAt: '2026-12-22T09:00:00.123459+00:00', beforeId: 'a19' },
      },
    });
    const short = ok([actionRow(1)]);
    expect(await createAdminRepository(clientWith(short)).listActions(null)).toMatchObject({
      ok: true,
      data: { nextCursor: null },
    });
  });

  it('refuses a page with a malformed row', async () => {
    const rpc = ok([actionRow(1), { ...actionRow(2), created_at: 'never' }]);
    expect(await createAdminRepository(clientWith(rpc)).listActions(null)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    });
  });

  it('sends trimmed reasons and community fields, with a blank description as null', async () => {
    const rpc = ok('c-new');
    const repo = createAdminRepository(clientWith(rpc));
    await repo.createCommunity(
      'key-1',
      { name: '  SPJIMR ', type: 'college', description: '  ', accessType: 'open' },
      ' New campus ',
    );
    expect(rpc).toHaveBeenCalledWith('admin_create_community', {
      p_request_key: 'key-1',
      p_name: 'SPJIMR',
      p_type: 'college',
      p_description: null,
      p_access_type: 'open',
      p_reason: 'New campus',
    });
  });

  it('passes decisions, status changes and report changes through, validating the reply', async () => {
    const decide = ok('rejected');
    expect(
      await createAdminRepository(clientWith(decide)).decideMembership('m1', false, 'No'),
    ).toEqual({
      ok: true,
      data: 'rejected',
    });
    expect(decide).toHaveBeenCalledWith('admin_decide_membership', {
      p_membership_id: 'm1',
      p_approve: false,
      p_reason: 'No',
    });
    const status = ok('suspended');
    await createAdminRepository(clientWith(status)).setUserStatus('u1', 'suspended', 'No-shows');
    expect(status).toHaveBeenCalledWith('admin_set_user_status', {
      p_user_id: 'u1',
      p_status: 'suspended',
      p_reason: 'No-shows',
    });
    expect(
      await createAdminRepository(clientWith(ok('deleted'))).setUserStatus('u1', 'suspended', 'x'),
    ).toMatchObject({ ok: false, error: { kind: 'unknown' } });
    expect(
      await createAdminRepository(clientWith(ok(-1))).updateCommunity(
        'c1',
        {
          name: 'A',
          type: 'college',
          description: '',
          accessType: 'open',
        },
        'x',
      ),
    ).toMatchObject({ ok: false });
  });

  it('maps refusals to admin errors', async () => {
    expect(
      await createAdminRepository(clientWith(failing('VRA01'))).listCommunities('active', null),
    ).toMatchObject({ ok: false, error: { kind: 'notAuthorized' } });
    expect(
      await createAdminRepository(clientWith(failing('VRA06'))).createCommunity(
        'k',
        { name: 'A', type: 'college', description: '', accessType: 'open' },
        'x',
      ),
    ).toMatchObject({ ok: false, error: { kind: 'duplicateName' } });
  });

  it('sends user search filters with a cursor', async () => {
    const rpc = ok([]);
    await createAdminRepository(clientWith(rpc)).listUsers(
      { text: '  bob ', status: 'blocked' },
      { afterName: 'Alice', afterId: 'u0' },
    );
    expect(rpc).toHaveBeenCalledWith('admin_list_users', {
      p_query: 'bob',
      p_status: 'blocked',
      p_after_name: 'Alice',
      p_after_id: 'u0',
      p_limit: 20,
    });
  });
});
