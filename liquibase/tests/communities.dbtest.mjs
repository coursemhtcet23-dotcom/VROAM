// Changelog 004 (Task 03): migration round trip, RLS, and membership behaviour.
// Run with `npm run test:db` (no Docker; see harness.mjs).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
} from './harness.mjs';

const changesets = loadChangesets();
const task03 = changesets.filter((cs) => cs.file.endsWith('004-communities-membership.sql'));

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  noProfile: '00000000-0000-4000-8000-00000000000c',
  open: '10000000-0000-4000-8000-000000000001',
  restricted: '10000000-0000-4000-8000-000000000002',
  archived: '10000000-0000-4000-8000-000000000003',
  missing: '10000000-0000-4000-8000-0000000000ff',
};

const functionExists = async (db, name) =>
  (await db.query(`SELECT 1 FROM pg_proc WHERE proname = $1`, [name])).rows.length > 0;

const tableExists = async (db, name) =>
  (await db.query(`SELECT to_regclass($1) AS t`, [name])).rows[0].t !== null;

describe('changelog round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  it('lists the 004 changesets, each with an explicit rollback', () => {
    assert.deepEqual(
      task03.map((cs) => cs.id),
      [
        'vroam:012-community-membership-events',
        'vroam:013-communities-active-name-index',
        'vroam:014-community-privileges-and-rls-policies',
        'vroam:015-community-membership-functions',
      ],
    );
    for (const cs of changesets) assert.ok(cs.rollback.trim(), `${cs.id} needs a rollback`);
  });

  it('applies, rolls back 004, re-applies, rolls everything back, and re-applies', async () => {
    await applyChangesets(db, changesets);
    assert.ok(await functionExists(db, 'join_community'));

    await rollbackChangesets(db, task03);
    assert.equal(await functionExists(db, 'join_community'), false);
    assert.equal(await tableExists(db, 'public.community_membership_events'), false);
    // Supabase's default grants are back, exactly as before 004.
    const grants = await db.query(
      `SELECT has_table_privilege('anon', 'public.communities', 'INSERT') AS anon_insert`,
    );
    assert.equal(grants.rows[0].anon_insert, true);

    await applyChangesets(db, task03);
    await rollbackChangesets(db, changesets);
    assert.equal(await tableExists(db, 'public.communities'), false);

    await applyChangesets(db, changesets);
    assert.ok(await functionExists(db, 'is_active_community_member'));
  });
});

describe('communities and membership (changelog 004)', () => {
  let db;
  const as = (userId, fn) => asCaller(db, userId, fn);
  const join = (userId, communityId) =>
    as(userId, (tx) => tx.query('SELECT public.join_community($1) AS s', [communityId])).then(
      (r) => r.rows[0].s,
    );
  const leave = (userId, communityId) =>
    as(userId, (tx) => tx.query('SELECT public.leave_community($1) AS s', [communityId])).then(
      (r) => r.rows[0].s,
    );
  const isActive = (userId, communityId) =>
    as(userId, (tx) =>
      tx.query('SELECT public.is_active_community_member($1) AS a', [communityId]),
    ).then((r) => r.rows[0].a);
  const listAll = (userId, afterName = null, afterId = null, limit = 30) =>
    as(userId, (tx) =>
      tx.query('SELECT * FROM public.list_communities($1, $2, $3)', [afterName, afterId, limit]),
    ).then((r) => r.rows);
  const membershipRow = async (userId, communityId) =>
    (
      await db.query(
        'SELECT id, status, left_at FROM public.community_members WHERE user_id = $1 AND community_id = $2',
        [userId, communityId],
      )
    ).rows;
  const setStatus = (userId, communityId, status) =>
    db.query(
      `UPDATE public.community_members SET status = $3,
         left_at = CASE WHEN $3 IN ('left', 'removed') THEN now() ELSE NULL END
       WHERE user_id = $1 AND community_id = $2`,
      [userId, communityId, status],
    );

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    // Test fixtures only, created as the database owner (what an admin would do in Task 11).
    await db.exec(`
      INSERT INTO auth.users (id) VALUES
        ('${ids.admin}'), ('${ids.alice}'), ('${ids.bob}'), ('${ids.noProfile}');
      INSERT INTO public.profiles (id, display_name) VALUES
        ('${ids.admin}', 'Admin'), ('${ids.alice}', 'Alice'), ('${ids.bob}', 'Bob');
      INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
        ('${ids.open}', 'Open Group', 'transit', 'open', 'active', '${ids.admin}'),
        ('${ids.restricted}', 'Restricted Group', 'college', 'restricted', 'active', '${ids.admin}'),
        ('${ids.archived}', 'Archived Group', 'other', 'open', 'archived', '${ids.admin}');
    `);
  });
  after(() => db.close());

  describe('unauthenticated (anon) callers', () => {
    for (const [label, sql, params] of [
      ['read communities', 'SELECT id FROM public.communities', []],
      ['read memberships', 'SELECT id FROM public.community_members', []],
      ['read membership history', 'SELECT id FROM public.community_membership_events', []],
      ['list communities', 'SELECT * FROM public.list_communities()', []],
      ['list my communities', 'SELECT * FROM public.list_my_communities()', []],
      ['join', 'SELECT public.join_community($1)', [ids.open]],
      ['leave', 'SELECT public.leave_community($1)', [ids.open]],
      ['check membership', 'SELECT public.is_active_community_member($1)', [ids.open]],
      [
        'insert a membership for someone',
        `INSERT INTO public.community_members (community_id, user_id) VALUES ($1, $2)`,
        [ids.open, ids.alice],
      ],
    ]) {
      it(`cannot ${label}`, async () => {
        assert.equal(await sqlStateOf(as(null, (tx) => tx.query(sql, params))), '42501');
      });
    }

    it('cannot call functions even as authenticated without a user id', async () => {
      const state = await sqlStateOf(
        db.transaction(async (tx) => {
          await tx.exec('SET LOCAL ROLE authenticated');
          return tx.query('SELECT public.join_community($1)', [ids.open]);
        }),
      );
      assert.equal(state, '28000');
    });
  });

  describe('signed-in users cannot write membership tables directly', () => {
    for (const [label, sql, params] of [
      [
        'insert their own active membership',
        `INSERT INTO public.community_members (community_id, user_id, status) VALUES ($1, $2, 'active')`,
        [ids.restricted, ids.alice],
      ],
      [
        'insert a membership for another user',
        `INSERT INTO public.community_members (community_id, user_id) VALUES ($1, $2)`,
        [ids.open, ids.bob],
      ],
      ['update memberships', `UPDATE public.community_members SET status = 'active'`, []],
      ['delete memberships', 'DELETE FROM public.community_members', []],
      [
        'create communities',
        `INSERT INTO public.communities (name, type, created_by) VALUES ('X', 'other', $1)`,
        [ids.alice],
      ],
      ['update communities', `UPDATE public.communities SET access_type = 'open'`, []],
      ['read the community creator', 'SELECT created_by FROM public.communities', []],
      ['read membership history', 'SELECT id FROM public.community_membership_events', []],
    ]) {
      it(`cannot ${label}`, async () => {
        assert.equal(await sqlStateOf(as(ids.alice, (tx) => tx.query(sql, params))), '42501');
      });
    }
  });

  describe('joining', () => {
    it('joins an open community immediately and idempotently', async () => {
      assert.equal(await join(ids.alice, ids.open), 'active');
      assert.equal(await join(ids.alice, ids.open), 'active');
      const rows = await membershipRow(ids.alice, ids.open);
      assert.equal(rows.length, 1);
      const events = await db.query(
        'SELECT from_status, to_status FROM public.community_membership_events WHERE membership_id = $1',
        [rows[0].id],
      );
      assert.deepEqual(events.rows, [{ from_status: null, to_status: 'active' }]);
    });

    it('creates a pending request for a restricted community, once', async () => {
      assert.equal(await join(ids.alice, ids.restricted), 'pending');
      assert.equal(await join(ids.alice, ids.restricted), 'pending');
      assert.equal((await membershipRow(ids.alice, ids.restricted)).length, 1);
    });

    it('only grants active membership checks for active memberships', async () => {
      assert.equal(await isActive(ids.alice, ids.open), true);
      assert.equal(await isActive(ids.alice, ids.restricted), false); // pending
      assert.equal(await isActive(ids.bob, ids.open), false); // not a member
    });

    it('acts only for the caller: joining never touches another user', async () => {
      assert.equal(await join(ids.bob, ids.open), 'active');
      assert.equal((await membershipRow(ids.alice, ids.open))[0].status, 'active');
      assert.equal((await membershipRow(ids.bob, ids.restricted)).length, 0);
    });

    it('rejects archived, unknown, and profile-less joins', async () => {
      assert.equal(await sqlStateOf(join(ids.alice, ids.archived)), 'VRC01');
      assert.equal(await sqlStateOf(join(ids.alice, ids.missing)), 'VRC01');
      assert.equal(await sqlStateOf(join(ids.noProfile, ids.open)), 'P0002');
    });

    it('lets a pending request through once the community becomes open', async () => {
      await db.query(`UPDATE public.communities SET access_type = 'open' WHERE id = $1`, [
        ids.restricted,
      ]);
      try {
        assert.equal(await join(ids.alice, ids.restricted), 'active');
      } finally {
        await db.query(`UPDATE public.communities SET access_type = 'restricted' WHERE id = $1`, [
          ids.restricted,
        ]);
        await setStatus(ids.alice, ids.restricted, 'pending');
      }
    });
  });

  describe('reading', () => {
    it('shows each user only their own membership rows', async () => {
      const alice = await as(ids.alice, (tx) =>
        tx.query('SELECT user_id FROM public.community_members'),
      );
      assert.ok(alice.rows.length >= 2);
      assert.ok(alice.rows.every((r) => r.user_id === ids.alice));
      const bob = await as(ids.bob, (tx) =>
        tx.query('SELECT user_id FROM public.community_members'),
      );
      assert.ok(bob.rows.every((r) => r.user_id === ids.bob));
    });

    it('shows only active communities, without the creator column', async () => {
      const rows = await as(ids.alice, (tx) =>
        tx.query('SELECT id, name, access_type FROM public.communities ORDER BY name'),
      );
      assert.deepEqual(
        rows.rows.map((r) => r.id),
        [ids.open, ids.restricted],
      );
    });

    it('lists communities with the caller’s status and exact active member counts', async () => {
      const alice = await listAll(ids.alice);
      const bob = await listAll(ids.bob);
      const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
      assert.deepEqual(
        alice.map((r) => r.name),
        ['Open Group', 'Restricted Group'],
      );
      assert.equal(byId(alice)[ids.open].membership_status, 'active');
      assert.equal(byId(alice)[ids.restricted].membership_status, 'pending');
      assert.equal(byId(bob)[ids.restricted].membership_status, null);
      assert.equal(Number(byId(alice)[ids.open].active_member_count), 2);
      assert.equal(Number(byId(alice)[ids.restricted].active_member_count), 0); // pending only
    });

    it('lists only active and pending memberships as “my communities”', async () => {
      const mine = await as(ids.alice, (tx) =>
        tx.query('SELECT id, membership_status FROM public.list_my_communities()'),
      );
      assert.deepEqual(mine.rows, [
        { id: ids.open, membership_status: 'active' },
        { id: ids.restricted, membership_status: 'pending' },
      ]);
    });
  });

  describe('leaving and rejoining', () => {
    it('leaves an active community idempotently and stops counting it', async () => {
      const before = (await membershipRow(ids.alice, ids.open))[0];
      assert.equal(await leave(ids.alice, ids.open), 'left');
      assert.equal(await leave(ids.alice, ids.open), 'left');
      const row = (await membershipRow(ids.alice, ids.open))[0];
      assert.equal(row.id, before.id);
      assert.equal(row.status, 'left');
      assert.ok(row.left_at);
      assert.equal(await isActive(ids.alice, ids.open), false);
      const open = (await listAll(ids.bob)).find((r) => r.id === ids.open);
      assert.equal(Number(open.active_member_count), 1);
    });

    it('rejoins by updating the same row and keeps the full history', async () => {
      const original = (await membershipRow(ids.alice, ids.open))[0];
      assert.equal(await join(ids.alice, ids.open), 'active');
      const rows = await membershipRow(ids.alice, ids.open);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, original.id);
      assert.equal(rows[0].left_at, null);
      const events = await db.query(
        `SELECT from_status, to_status FROM public.community_membership_events
         WHERE membership_id = $1 ORDER BY id`,
        [original.id],
      );
      assert.deepEqual(events.rows, [
        { from_status: null, to_status: 'active' },
        { from_status: 'active', to_status: 'left' },
        { from_status: 'left', to_status: 'active' },
      ]);
    });

    it('cannot leave a pending request or a community never joined', async () => {
      assert.equal(await sqlStateOf(leave(ids.alice, ids.restricted)), 'VRC04');
      assert.equal(await sqlStateOf(leave(ids.bob, ids.restricted)), 'VRC04');
    });
  });

  describe('admin decisions are respected (statuses set by Task 11)', () => {
    it('a rejected request cannot be re-requested and grants nothing', async () => {
      await setStatus(ids.alice, ids.restricted, 'rejected');
      assert.equal(await sqlStateOf(join(ids.alice, ids.restricted)), 'VRC02');
      assert.equal(await isActive(ids.alice, ids.restricted), false);
      const status = (await listAll(ids.alice)).find((r) => r.id === ids.restricted);
      assert.equal(status.membership_status, 'rejected');
    });

    it('a removed member cannot rejoin themselves', async () => {
      await setStatus(ids.bob, ids.open, 'removed');
      assert.equal(await sqlStateOf(join(ids.bob, ids.open)), 'VRC03');
      assert.equal(await isActive(ids.bob, ids.open), false);
    });

    it('membership in an archived community grants nothing', async () => {
      await db.query(`UPDATE public.communities SET status = 'archived' WHERE id = $1`, [ids.open]);
      try {
        assert.equal(await isActive(ids.alice, ids.open), false);
        const mine = await as(ids.alice, (tx) =>
          tx.query('SELECT id FROM public.list_my_communities()'),
        );
        assert.equal(
          mine.rows.some((r) => r.id === ids.open),
          false,
        );
      } finally {
        await db.query(`UPDATE public.communities SET status = 'active' WHERE id = $1`, [ids.open]);
      }
    });
  });

  describe('pagination with a realistic list size', () => {
    before(async () => {
      await db.query(
        `INSERT INTO public.communities (name, type, access_type, created_by)
         SELECT 'Community ' || lpad(n::text, 4, '0'), 'other',
                CASE WHEN n % 3 = 0 THEN 'restricted' ELSE 'open' END, $1
         FROM generate_series(1, 500) AS n`,
        [ids.admin],
      );
    });

    it('pages through every active community exactly once, in order', async () => {
      const seen = [];
      let cursor = [null, null];
      for (;;) {
        const page = await listAll(ids.alice, cursor[0], cursor[1], 100);
        if (page.length === 0) break;
        seen.push(...page);
        const last = page[page.length - 1];
        cursor = [last.name, last.id];
      }
      assert.equal(seen.length, 502);
      assert.equal(new Set(seen.map((r) => r.id)).size, 502);
      const names = seen.map((r) => r.name);
      assert.deepEqual(names, [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    });

    it('clamps the page size to 1..100', async () => {
      assert.equal((await listAll(ids.alice, null, null, 1000)).length, 100);
      assert.equal((await listAll(ids.alice, null, null, 0)).length, 1);
    });

    it('can use the partial name index for the active-community scan', async () => {
      await db.exec('ANALYZE public.communities');
      const plan = await db.transaction(async (tx) => {
        await tx.exec('SET LOCAL enable_seqscan = off');
        return tx.query(
          `EXPLAIN SELECT id FROM public.communities WHERE status = 'active'
           AND (name, id) > ('Community 0100', '${ids.missing}') ORDER BY name, id LIMIT 30`,
        );
      });
      const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n');
      assert.match(text, /communities_active_name_idx/);
    });
  });
});
