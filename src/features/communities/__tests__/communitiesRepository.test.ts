import type { SupabaseClient } from '@supabase/supabase-js';

import {
  COMMUNITY_PAGE_SIZE,
  createCommunitiesRepository,
  parseCommunityRow,
  toCommunityError,
} from '../communitiesRepository';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'c1',
  name: 'Western Line',
  type: 'transit',
  description: null,
  logo_url: null,
  access_type: 'open',
  membership_status: null,
  active_member_count: 4,
  ...overrides,
});

const clientWith = (rpc: jest.Mock) => ({ rpc }) as unknown as SupabaseClient;

describe('toCommunityError', () => {
  it.each([
    ['VRC01', 'unavailable'],
    ['VRC02', 'rejected'],
    ['VRC03', 'removed'],
    ['VRC04', 'notActive'],
    ['VRU01', 'accountRestricted'],
    ['VRD06', 'deletionPending'],
    ['P0002', 'profileMissing'],
    ['28000', 'sessionExpired'],
    ['42501', 'forbidden'],
    ['23505', 'unknown'],
  ])('maps %s to %s', (code, kind) => {
    expect(toCommunityError({ code, message: 'x' }).kind).toBe(kind);
  });

  it('detects network failures', () => {
    expect(toCommunityError({ code: '', message: 'TypeError: Network request failed' }).kind).toBe(
      'offline',
    );
  });
});

describe('parseCommunityRow', () => {
  it('maps a database row', () => {
    expect(
      parseCommunityRow(row({ description: 'Daily commuters', active_member_count: '12' })),
    ).toEqual({
      id: 'c1',
      name: 'Western Line',
      type: 'transit',
      description: 'Daily commuters',
      logoUrl: null,
      accessType: 'open',
      membershipStatus: null,
      activeMemberCount: 12,
    });
  });

  it.each([
    ['an unknown type', { type: 'club' }],
    ['an unknown access type', { access_type: 'invite' }],
    ['an unknown status', { membership_status: 'banned' }],
    ['a negative count', { active_member_count: -1 }],
    ['a missing id', { id: undefined }],
  ])('rejects %s', (_label, overrides) => {
    expect(parseCommunityRow(row(overrides))).toBeNull();
  });
});

describe('createCommunitiesRepository', () => {
  it('requests the first page and returns a cursor when the page is full', async () => {
    const rows = Array.from({ length: COMMUNITY_PAGE_SIZE }, (_, i) =>
      row({ id: `c${i}`, name: `Community ${String(i).padStart(2, '0')}` }),
    );
    const rpc = jest.fn().mockResolvedValue({ data: rows, error: null });
    const result = await createCommunitiesRepository(clientWith(rpc)).listCommunities(null);

    expect(rpc).toHaveBeenCalledWith('list_communities', {
      p_after_name: null,
      p_after_id: null,
      p_limit: COMMUNITY_PAGE_SIZE,
    });
    expect(result).toMatchObject({
      ok: true,
      data: { nextCursor: { name: 'Community 29', id: 'c29' } },
    });
  });

  it('passes the cursor and reports the last page', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [row()], error: null });
    const result = await createCommunitiesRepository(clientWith(rpc)).listCommunities({
      name: 'M',
      id: 'c0',
    });
    expect(rpc).toHaveBeenCalledWith('list_communities', {
      p_after_name: 'M',
      p_after_id: 'c0',
      p_limit: COMMUNITY_PAGE_SIZE,
    });
    expect(result).toMatchObject({ ok: true, data: { nextCursor: null } });
  });

  it('treats malformed rows as an error rather than showing partial data', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [row(), { id: 1 }], error: null });
    const result = await createCommunitiesRepository(clientWith(rpc)).listMyCommunities();
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('joins and leaves through the membership functions only', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: 'pending', error: null })
      .mockResolvedValueOnce({ data: 'left', error: null });
    const repo = createCommunitiesRepository(clientWith(rpc));

    expect(await repo.join('c1')).toEqual({ ok: true, data: 'pending' });
    expect(await repo.leave('c1')).toEqual({ ok: true, data: 'left' });
    expect(rpc).toHaveBeenNthCalledWith(1, 'join_community', { p_community_id: 'c1' });
    expect(rpc).toHaveBeenNthCalledWith(2, 'leave_community', { p_community_id: 'c1' });
  });

  it('maps a rejected join to its own error', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRC02', message: 'x' } });
    const result = await createCommunitiesRepository(clientWith(rpc)).join('c1');
    expect(result).toMatchObject({ ok: false, error: { kind: 'rejected' } });
  });
});
