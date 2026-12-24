// Changelog 012 (Task 11): admin and community operations. Ordinary user, moderator and admin
// sessions; direct unauthorized RPC and table calls; audited, atomic membership decisions,
// community create/edit/archive, user status and report review; append-only audit rows;
// account-status enforcement that keeps history. Run with `npm run test:db` (see harness.mjs).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  asCaller,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  TEST_PINS,
} from './harness.mjs';

const changesets = loadChangesets();
const task11 = changesets.filter((cs) => cs.file.endsWith('012-admin-operations.sql'));
const CLIENT_FUNCTIONS = [
  'get_my_account_access',
  'admin_list_membership_requests',
  'admin_decide_membership',
  'admin_list_communities',
  'admin_create_community',
  'admin_update_community',
  'admin_archive_community',
  'admin_list_users',
  'admin_set_user_status',
  'admin_list_reports',
  'admin_update_report',
  'admin_list_actions',
];
const INTERNAL_FUNCTIONS = [
  'staff_role_of',
  'require_staff',
  'require_admin_reason',
  'record_admin_action',
  'validate_community_fields',
  'apply_membership_decision',
];

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  mod: '00000000-0000-4000-8000-000000000002',
  cara: '00000000-0000-4000-8000-0000000000ca', // ride creator
  alice: '00000000-0000-4000-8000-00000000000a',
  bob: '00000000-0000-4000-8000-00000000000b',
  dave: '00000000-0000-4000-8000-00000000000d',
  eve: '00000000-0000-4000-8000-00000000000e',
  a: '40000000-0000-4000-8000-00000000000a', // open
  b: '40000000-0000-4000-8000-00000000000b', // restricted
};

/** Every admin client call with arguments that would pass validation. */
const ADMIN_CALLS = {
  moderator: [
    'SELECT * FROM public.admin_list_membership_requests()',
    `SELECT public.admin_decide_membership('${randomUUID()}', true, 'ok')`,
    'SELECT * FROM public.admin_list_reports()',
    `SELECT public.admin_update_report('${randomUUID()}', 'reviewing', 'ok')`,
    'SELECT * FROM public.admin_list_actions()',
  ],
  admin: [
    'SELECT * FROM public.admin_list_communities()',
    `SELECT public.admin_create_community('${randomUUID()}', 'Gamma', 'college', null, 'open', 'ok')`,
    `SELECT public.admin_update_community('${ids.a}', 'Alpha', 'college', null, 'open', 'ok')`,
    `SELECT public.admin_archive_community('${ids.a}', 'ok')`,
    'SELECT * FROM public.admin_list_users()',
    `SELECT public.admin_set_user_status('${ids.bob}', 'suspended', 'ok')`,
  ],
};

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function seed(db) {
  await db.exec(`
    INSERT INTO auth.users (id) VALUES ('${ids.admin}'), ('${ids.mod}'), ('${ids.cara}'),
      ('${ids.alice}'), ('${ids.bob}'), ('${ids.dave}'), ('${ids.eve}');
    INSERT INTO public.profiles (id, display_name) VALUES
      ('${ids.admin}', 'Admin Ana'), ('${ids.mod}', 'Moderator Mo'), ('${ids.cara}', 'Cara Shah'),
      ('${ids.alice}', 'Alice Iyer'), ('${ids.bob}', 'Bob Mehta'), ('${ids.dave}', 'Dave Rao'),
      ('${ids.eve}', 'Eve 100%_Real');
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES
      ('${ids.cara}', '+919777777777', 'cara.shah@oksbi'),
      ('${ids.alice}', '+919888888888', 'alice@okicici');
    -- Operator bootstrap (liquibase/README.md): roles are inserted in the SQL editor only.
    INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.admin}', 'admin'), ('${ids.mod}', 'moderator');
    INSERT INTO public.communities (id, name, type, access_type, status, created_by) VALUES
      ('${ids.a}', 'Alpha', 'college', 'open', 'active', '${ids.admin}'),
      ('${ids.b}', 'Beta', 'company', 'restricted', 'active', '${ids.admin}');
    INSERT INTO public.community_members (community_id, user_id, status) VALUES
      ('${ids.a}', '${ids.cara}', 'active'), ('${ids.a}', '${ids.alice}', 'active'),
      ('${ids.a}', '${ids.bob}', 'active'), ('${ids.a}', '${ids.dave}', 'active');
  `);
}

function helpers(getDb) {
  const call = (userId, sql, params) => asCaller(getDb(), userId, (tx) => tx.query(sql, params));
  const rows = (userId, sql, params) => call(userId, sql, params).then((r) => r.rows);
  const scalar = (userId, sql, params) => call(userId, sql, params).then((r) => Object.values(r.rows[0])[0]);
  const owner = (sql, params) => getDb().query(sql, params).then((r) => r.rows);
  const ownerScalar = (sql, params) => owner(sql, params).then((r) => Object.values(r[0])[0]);

  const auditCount = () => ownerScalar('SELECT count(*)::int FROM public.admin_actions');
  const notificationCount = (userId) =>
    ownerScalar('SELECT count(*)::int FROM public.notifications WHERE user_id = $1', [userId]);
  const membership = (community, user) =>
    owner('SELECT id, status FROM public.community_members WHERE community_id = $1 AND user_id = $2', [community, user]).then(
      (r) => r[0] ?? null,
    );
  const join = (user, community) => scalar(user, 'SELECT public.join_community($1)', [community]);
  const decide = (actor, membershipId, approve, reason = 'Checked the member list') =>
    scalar(actor, 'SELECT public.admin_decide_membership($1, $2, $3)', [membershipId, approve, reason]);
  const setStatus = (actor, user, status, reason = 'Repeated no-shows') =>
    scalar(actor, 'SELECT public.admin_set_user_status($1, $2, $3)', [user, status, reason]);
  const createCommunity = (actor, name, access = 'open', key = randomUUID(), reason = 'New campus') =>
    scalar(actor, 'SELECT public.admin_create_community($1, $2, $3, $4, $5, $6)', [key, name, 'college', 'A test group', access, reason]);
  const updateCommunity = (actor, id, fields, reason = 'Fix details') =>
    scalar(actor, 'SELECT public.admin_update_community($1, $2, $3, $4, $5, $6)', [
      id,
      fields.name,
      fields.type,
      fields.description,
      fields.access,
      reason,
    ]);
  const createRide = (creator = ids.cara) =>
    scalar(creator, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)', [
      randomUUID(),
      'Borivali West',
      'NMIMS',
      hoursFromNow(3),
      4,
      'cab',
      'equal',
      null,
      null,
      [ids.a],
      ...TEST_PINS,
    ]);
  const request = (rider, ride) =>
    call(rider, 'SELECT * FROM public.request_to_join_with_locations($1, $2, $3, $4, $5, $6, $7, $8)', [randomUUID(), ride, 'Borivali West', 'NMIMS', ...TEST_PINS]).then(
      (r) => r.rows[0].request_id,
    );
  const respond = (creator, requestId, accept) =>
    scalar(creator, 'SELECT public.respond_to_join_request($1, $2)', [requestId, accept]);
  const lastAudit = () =>
    owner('SELECT * FROM public.admin_actions ORDER BY created_at DESC, id DESC LIMIT 1').then((r) => r[0]);

  return {
    call,
    rows,
    scalar,
    owner,
    ownerScalar,
    auditCount,
    notificationCount,
    membership,
    join,
    decide,
    setStatus,
    createCommunity,
    updateCommunity,
    createRide,
    request,
    respond,
    lastAudit,
  };
}

describe('changelog 012 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const state = async () =>
    (
      await db.query(
        `SELECT has_table_privilege('authenticated', 'public.admin_roles', 'SELECT') AS roles,
                has_table_privilege('authenticated', 'public.admin_actions', 'INSERT') AS actions,
                has_table_privilege('authenticated', 'public.reports', 'SELECT') AS reports,
                (SELECT count(*)::int FROM pg_trigger WHERE tgname = ANY($1)) AS triggers,
                (SELECT count(*)::int FROM pg_proc WHERE proname = ANY($2)) AS functions,
                to_regclass('public.admin_actions_created_idx') IS NOT NULL AS idx`,
        [
          [
            'admin_actions_append_only',
            'community_members_accounts_active',
            'ride_requests_accounts_active',
            'ride_members_accounts_active',
          ],
          CLIENT_FUNCTIONS.concat(INTERNAL_FUNCTIONS, ['prevent_admin_action_changes', 'ensure_accounts_active']),
        ],
      )
    ).rows[0];

  it('applies, rolls back 012 (restoring privileges, dropping its triggers, indexes and functions), and re-applies', async () => {
    assert.deepEqual(
      task11.map((cs) => cs.id),
      ['vroam:039-admin-privileges-and-audit-retention', 'vroam:040-account-status-enforcement', 'vroam:041-admin-functions'],
    );
    const applied = { roles: false, actions: false, reports: false, triggers: 4, functions: 20, idx: true };
    await applyChangesets(db, changesets.slice(0, changesets.indexOf(task11[0])));
    await applyChangesets(db, task11);
    assert.deepEqual(await state(), applied);
    await rollbackChangesets(db, task11);
    assert.deepEqual(await state(), { roles: true, actions: true, reports: true, triggers: 0, functions: 0, idx: false });
    await applyChangesets(db, task11);
    assert.deepEqual(await state(), applied);
  });
});

describe('changelog 012 behaviour', () => {
  let db;
  const h = helpers(() => db);
  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
    await seed(db);
  });
  after(() => db.close());

  describe('access', () => {
    it('refuses anonymous callers every client function', async () => {
      for (const sql of ['SELECT * FROM public.get_my_account_access()', ...ADMIN_CALLS.moderator, ...ADMIN_CALLS.admin]) {
        assert.equal(await sqlStateOf(h.call(null, sql)), '42501', sql);
      }
    });

    it('refuses an ordinary user every admin function, even by direct RPC', async () => {
      for (const sql of [...ADMIN_CALLS.moderator, ...ADMIN_CALLS.admin]) {
        assert.equal(await sqlStateOf(h.call(ids.alice, sql)), 'VRA01', sql);
      }
      assert.deepEqual(await h.rows(ids.alice, 'SELECT * FROM public.get_my_account_access()'), [
        { account_status: 'active', staff_role: null },
      ]);
    });

    it('gives clients no table access to roles, audit rows or reports, and no internal helpers', async () => {
      const audit = await h.auditCount();
      for (const sql of [
        'SELECT * FROM public.admin_roles',
        `INSERT INTO public.admin_roles (user_id, role) VALUES ('${ids.alice}', 'admin')`,
        `UPDATE public.admin_roles SET role = 'admin'`,
        'SELECT * FROM public.admin_actions',
        `INSERT INTO public.admin_actions (admin_user_id, action_type, target_type, target_id) VALUES ('${ids.alice}', 'x', 'user', '${ids.bob}')`,
        'SELECT * FROM public.reports',
        `INSERT INTO public.reports (reporter_id, reported_user_id, reason) VALUES ('${ids.alice}', '${ids.bob}', 'x')`,
        `UPDATE public.profiles SET status = 'active' WHERE id = '${ids.alice}'`,
        `SELECT public.staff_role_of('${ids.admin}')`,
        'SELECT public.require_staff(false)',
        `SELECT public.record_admin_action('${ids.alice}', 'x', 'user', '${ids.bob}', 'x', '{}')`,
        `SELECT public.apply_membership_decision('${ids.alice}', '${randomUUID()}', true, 'x', null)`,
      ]) {
        // An admin is refused direct table access too: only the functions may write.
        for (const user of [ids.alice, ids.admin]) {
          assert.equal(await sqlStateOf(h.call(user, sql)), '42501', `${user}: ${sql}`);
        }
      }
      assert.equal(await h.auditCount(), audit);
      assert.equal(await h.ownerScalar('SELECT count(*)::int FROM public.admin_roles'), 2);
    });

    it('limits a moderator to reviews and the audit log', async () => {
      for (const sql of ADMIN_CALLS.admin) {
        assert.equal(await sqlStateOf(h.call(ids.mod, sql)), 'VRA01', sql);
      }
      await h.rows(ids.mod, 'SELECT * FROM public.admin_list_membership_requests()');
      await h.rows(ids.mod, 'SELECT * FROM public.admin_list_reports()');
      await h.rows(ids.mod, 'SELECT * FROM public.admin_list_actions()');
      assert.deepEqual(await h.rows(ids.mod, 'SELECT * FROM public.get_my_account_access()'), [
        { account_status: 'active', staff_role: 'moderator' },
      ]);
    });

    it('takes staff powers away from a suspended staff member', async () => {
      await db.query(`UPDATE public.profiles SET status = 'suspended' WHERE id = $1`, [ids.mod]);
      try {
        assert.equal(await sqlStateOf(h.call(ids.mod, ADMIN_CALLS.moderator[0])), 'VRA01');
        assert.deepEqual(await h.rows(ids.mod, 'SELECT * FROM public.get_my_account_access()'), [
          { account_status: 'suspended', staff_role: null },
        ]);
      } finally {
        await db.query(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.mod]);
      }
    });
  });

  describe('restricted membership requests', () => {
    it('approves atomically: membership, event, notification and audit row together, once', async () => {
      assert.equal(await h.join(ids.alice, ids.b), 'pending');
      const { id } = await h.membership(ids.b, ids.alice);
      const queue = await h.rows(ids.mod, 'SELECT * FROM public.admin_list_membership_requests()');
      assert.deepEqual(
        queue.map((r) => [r.membership_id, r.community_name, r.display_name, r.account_status]),
        [[id, 'Beta', 'Alice Iyer', 'active']],
      );
      assert.deepEqual(Object.keys(queue[0]).sort(), [
        'account_status',
        'community_id',
        'community_name',
        'display_name',
        'membership_id',
        'profile_photo_url',
        'requested_at',
        'user_id',
      ]);

      for (const reason of [null, '   ', 'x'.repeat(501)]) {
        assert.equal(await sqlStateOf(h.decide(ids.mod, id, true, reason)), 'VRA03');
      }
      const audit = await h.auditCount();
      const notes = await h.notificationCount(ids.alice);
      assert.equal(await h.decide(ids.mod, id, true, '  Works at Beta  '), 'active');
      assert.equal((await h.membership(ids.b, ids.alice)).status, 'active');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.is_active_community_member($1)', [ids.b]), true);

      const audited = await h.lastAudit();
      assert.equal(audited.admin_user_id, ids.mod);
      assert.equal(audited.action_type, 'membership_approved');
      assert.equal(audited.target_type, 'community_member');
      assert.equal(audited.target_id, id);
      assert.equal(audited.reason, 'Works at Beta');
      assert.ok(audited.created_at instanceof Date);
      assert.deepEqual(audited.metadata, { community_id: ids.b, user_id: ids.alice, from: 'pending', to: 'active' });
      assert.deepEqual(
        await h.owner(
          `SELECT from_status, to_status, actor_id FROM public.community_membership_events
           WHERE membership_id = $1 ORDER BY id`,
          [id],
        ),
        [
          { from_status: null, to_status: 'pending', actor_id: ids.alice },
          { from_status: 'pending', to_status: 'active', actor_id: ids.mod },
        ],
      );
      const [note] = await h.owner(
        'SELECT type, title, message, entity_type, entity_id FROM public.notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
        [ids.alice],
      );
      assert.deepEqual(note, {
        type: 'membership_approved',
        title: 'Community request approved',
        message: 'You’re now a member of Beta.'.replace('’', "'"),
        entity_type: 'community',
        entity_id: ids.b,
      });
      assert.equal(await h.auditCount(), audit + 1);
      assert.equal(await h.notificationCount(ids.alice), notes + 1);

      // A retry of the same decision changes nothing; the opposite decision is refused.
      assert.equal(await h.decide(ids.mod, id, true), 'active');
      assert.equal(await sqlStateOf(h.decide(ids.mod, id, false)), 'VRA04');
      assert.equal(await h.auditCount(), audit + 1);
      assert.equal(await h.notificationCount(ids.alice), notes + 1);
      assert.deepEqual(await h.rows(ids.mod, 'SELECT * FROM public.admin_list_membership_requests()'), []);
    });

    it('declines: the user is told, and cannot request again', async () => {
      await h.join(ids.bob, ids.b);
      const { id } = await h.membership(ids.b, ids.bob);
      assert.equal(await h.decide(ids.admin, id, false, 'Not an employee'), 'rejected');
      assert.equal((await h.lastAudit()).action_type, 'membership_rejected');
      const [note] = await h.owner(
        `SELECT type, message FROM public.notifications WHERE user_id = $1 AND type LIKE 'membership%'`,
        [ids.bob],
      );
      assert.deepEqual(note, { type: 'membership_rejected', message: "Your request to join Beta wasn't approved." });
      assert.equal(await sqlStateOf(h.join(ids.bob, ids.b)), 'VRC02');
      assert.equal(await sqlStateOf(h.decide(ids.admin, randomUUID(), true)), 'VRA02');
    });

    it('refuses to approve a restricted account and leaves nothing behind', async () => {
      await h.join(ids.dave, ids.b);
      const { id } = await h.membership(ids.b, ids.dave);
      await db.query(`UPDATE public.profiles SET status = 'suspended' WHERE id = $1`, [ids.dave]);
      try {
        const audit = await h.auditCount();
        const notes = await h.notificationCount(ids.dave);
        assert.equal(await sqlStateOf(h.decide(ids.mod, id, true)), 'VRU02');
        assert.equal((await h.membership(ids.b, ids.dave)).status, 'pending');
        assert.equal(await h.auditCount(), audit);
        assert.equal(await h.notificationCount(ids.dave), notes);
        assert.equal(
          await h.ownerScalar('SELECT count(*)::int FROM public.community_membership_events WHERE membership_id = $1', [id]),
          1,
        );
        // Declining a restricted account is still possible.
        assert.equal(await h.decide(ids.mod, id, false), 'rejected');
      } finally {
        await db.query(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.dave]);
      }
    });

    it('hides and refuses requests to an archived community', async () => {
      const group = await h.createCommunity(ids.admin, 'Archive Club', 'restricted');
      await h.join(ids.eve, group);
      const { id } = await h.membership(group, ids.eve);
      await h.scalar(ids.admin, 'SELECT public.admin_archive_community($1, $2)', [group, 'Closed']);
      const queue = await h.rows(ids.mod, 'SELECT membership_id FROM public.admin_list_membership_requests(50)');
      assert.ok(!queue.some((r) => r.membership_id === id));
      assert.equal(await sqlStateOf(h.decide(ids.mod, id, true)), 'VRA04');
      assert.equal((await h.membership(group, ids.eve)).status, 'pending');
    });

    it('pages the queue oldest first with a two-part cursor', async () => {
      const group = await h.createCommunity(ids.admin, 'Queue Club', 'restricted');
      const members = [ids.cara, ids.eve, ids.alice];
      for (const user of members) {
        await h.join(user, group);
        await db.query(`UPDATE public.community_members SET joined_at = now() - interval '1 hour' * $1 WHERE user_id = $2 AND community_id = $3`, [
          members.length - members.indexOf(user),
          user,
          group,
        ]);
      }
      const page1 = await h.rows(ids.mod, 'SELECT * FROM public.admin_list_membership_requests(2)');
      assert.deepEqual(page1.map((r) => r.user_id), [ids.cara, ids.eve]);
      const last = page1[1];
      const page2 = await h.rows(ids.mod, 'SELECT * FROM public.admin_list_membership_requests(2, $1, $2)', [
        last.requested_at,
        last.membership_id,
      ]);
      assert.deepEqual(page2.map((r) => r.user_id), [ids.alice]);
      assert.equal(
        await sqlStateOf(h.call(ids.mod, 'SELECT * FROM public.admin_list_membership_requests(2, now(), null)')),
        'VRA03',
      );
    });
  });

  describe('communities', () => {
    it('creates a community with validation, a retry key and a case-insensitive unique name', async () => {
      for (const args of [
        ['', 'college', null, 'open'],
        ['x'.repeat(81), 'college', null, 'open'],
        ['Delta', 'castle', null, 'open'],
        ['Delta', 'college', 'x'.repeat(501), 'open'],
        ['Delta', 'college', null, 'secret'],
      ]) {
        assert.equal(
          await sqlStateOf(
            h.call(ids.admin, 'SELECT public.admin_create_community($1, $2, $3, $4, $5, $6)', [randomUUID(), ...args, 'ok']),
          ),
          'VRA03',
          JSON.stringify(args),
        );
      }
      const audit = await h.auditCount();
      const key = randomUUID();
      const id = await h.createCommunity(ids.admin, '  Delta Campus ', 'open', key);
      assert.equal(await h.createCommunity(ids.admin, 'Delta Campus', 'open', key), id);
      assert.equal(await h.auditCount(), audit + 1);
      const audited = await h.lastAudit();
      assert.deepEqual([audited.action_type, audited.target_id, audited.metadata.request_key, audited.metadata.name], [
        'community_created',
        id,
        key,
        'Delta Campus',
      ]);
      assert.equal(await sqlStateOf(h.createCommunity(ids.admin, 'delta CAMPUS')), 'VRA06');

      const listed = await h.rows(ids.eve, 'SELECT name, access_type, active_member_count FROM public.list_communities()');
      assert.ok(listed.some((c) => c.name === 'Delta Campus' && c.access_type === 'open'));
      assert.equal(
        await h.ownerScalar('SELECT created_by FROM public.communities WHERE id = $1', [id]),
        ids.admin,
      );
    });

    it('edits only when something changed, recording before and after', async () => {
      const id = await h.createCommunity(ids.admin, 'Epsilon', 'open');
      const audit = await h.auditCount();
      const same = { name: 'Epsilon', type: 'college', description: 'A test group', access: 'open' };
      assert.equal(await h.updateCommunity(ids.admin, id, same), 0);
      assert.equal(await h.auditCount(), audit);
      await h.updateCommunity(ids.admin, id, { ...same, name: 'Epsilon Hub', description: null });
      const audited = await h.lastAudit();
      assert.equal(audited.action_type, 'community_updated');
      assert.deepEqual(audited.metadata, {
        before: { name: 'Epsilon', description: 'A test group' },
        after: { name: 'Epsilon Hub', description: null },
      });
      assert.equal(await sqlStateOf(h.updateCommunity(ids.admin, id, { ...same, name: 'alpha' })), 'VRA06');
      assert.equal(await sqlStateOf(h.updateCommunity(ids.admin, randomUUID(), same)), 'VRA02');
    });

    it('opening a restricted community approves its pending requests, except restricted accounts', async () => {
      const id = await h.createCommunity(ids.admin, 'Zeta', 'restricted');
      await h.join(ids.cara, id);
      await h.join(ids.dave, id);
      await db.query(`UPDATE public.profiles SET status = 'blocked' WHERE id = $1`, [ids.dave]);
      try {
        const audit = await h.auditCount();
        const approved = await h.updateCommunity(ids.admin, id, {
          name: 'Zeta',
          type: 'college',
          description: 'A test group',
          access: 'open',
        });
        assert.equal(approved, 1);
        assert.equal((await h.membership(id, ids.cara)).status, 'active');
        assert.equal((await h.membership(id, ids.dave)).status, 'pending');
        assert.equal(await h.auditCount(), audit + 2); // the edit and one approval
        const [approval] = await h.owner(
          `SELECT metadata FROM public.admin_actions WHERE action_type = 'membership_approved' AND target_id = $1`,
          [(await h.membership(id, ids.cara)).id],
        );
        assert.equal(approval.metadata.via, 'community_opened');
        assert.equal(approval.metadata.user_id, ids.cara);
      } finally {
        await db.query(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [ids.dave]);
      }
    });

    it('archiving hides the community and blocks joining, but keeps memberships and rides', async () => {
      const id = await h.createCommunity(ids.admin, 'Eta', 'open');
      await h.join(ids.cara, id);
      await h.join(ids.alice, id);
      const ride = await h.scalar(ids.cara, 'SELECT public.create_ride_with_locations($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)', [
        randomUUID(),
        'Andheri',
        'Eta Gate',
        hoursFromNow(5),
        3,
        'cab',
        'equal',
        null,
        null,
        [id],
        ...TEST_PINS,
      ]);
      const memberships = await h.ownerScalar('SELECT count(*)::int FROM public.community_members WHERE community_id = $1', [id]);
      const audit = await h.auditCount();

      assert.equal(await h.scalar(ids.admin, 'SELECT public.admin_archive_community($1, $2)', [id, 'Merged into Alpha']), 'archived');
      assert.equal(await h.scalar(ids.admin, 'SELECT public.admin_archive_community($1, $2)', [id, 'again']), 'archived');
      assert.equal(await h.auditCount(), audit + 1);

      assert.ok(!(await h.rows(ids.eve, 'SELECT id FROM public.list_communities()')).some((c) => c.id === id));
      assert.ok(!(await h.rows(ids.alice, 'SELECT id FROM public.list_my_communities()')).some((c) => c.id === id));
      assert.equal(await sqlStateOf(h.join(ids.eve, id)), 'VRC01');
      assert.equal(await h.scalar(ids.alice, 'SELECT public.is_active_community_member($1)', [id]), false);
      assert.equal(await sqlStateOf(h.call(ids.alice, 'SELECT * FROM public.list_community_rides($1)', [id])), 'VRR11');
      // History stays: memberships, the ride (still open to its creator) and the community row.
      assert.equal(
        await h.ownerScalar('SELECT count(*)::int FROM public.community_members WHERE community_id = $1', [id]),
        memberships,
      );
      assert.equal((await h.rows(ids.cara, 'SELECT * FROM public.get_my_ride($1)', [ride])).length, 1);
      const archived = await h.rows(ids.admin, `SELECT id, status FROM public.admin_list_communities('archived')`);
      assert.deepEqual(archived.filter((c) => c.id === id), [{ id, status: 'archived' }]);
      assert.equal(
        await sqlStateOf(
          h.updateCommunity(ids.admin, id, { name: 'Eta', type: 'college', description: null, access: 'open' }),
        ),
        'VRA04',
      );
    });

    it('lists communities with member and pending counts, paged by name', async () => {
      const all = await h.rows(ids.admin, 'SELECT * FROM public.admin_list_communities(null, 50)');
      const beta = all.find((c) => c.id === ids.b);
      assert.equal(Number(beta.active_member_count), 1); // Alice, approved above
      assert.equal(Number(beta.pending_request_count), 0);
      const page1 = await h.rows(ids.admin, 'SELECT * FROM public.admin_list_communities(null, 2)');
      const page2 = await h.rows(ids.admin, 'SELECT * FROM public.admin_list_communities(null, 2, $1, $2)', [
        page1[1].name,
        page1[1].id,
      ]);
      assert.deepEqual(
        [...page1, ...page2].map((c) => c.id),
        all.slice(0, 4).map((c) => c.id),
      );
      assert.equal(await sqlStateOf(h.call(ids.admin, `SELECT * FROM public.admin_list_communities('gone')`)), 'VRA03');
    });
  });

  describe('user status', () => {
    it('blocks new actions for a suspended user but keeps what they already have', async () => {
      // Before: Bob has a settling ride with Cara, and a pending request on another ride.
      const settling = await h.createRide();
      await h.respond(ids.cara, await h.request(ids.bob, settling), true);
      await h.scalar(ids.cara, 'SELECT public.start_ride($1)', [settling]);
      await h.scalar(ids.cara, 'SELECT public.finalize_ride_fare($1, $2)', [settling, 50000]);
      const open = await h.createRide();
      const pending = await h.request(ids.bob, open);
      const rideCount = await h.ownerScalar('SELECT count(*)::int FROM public.rides');

      const audit = await h.auditCount();
      assert.equal(await h.setStatus(ids.admin, ids.bob, 'suspended'), 'suspended');
      assert.equal(await h.setStatus(ids.admin, ids.bob, 'suspended'), 'suspended');
      assert.equal(await h.auditCount(), audit + 1);
      const audited = await h.lastAudit();
      assert.deepEqual(
        [audited.admin_user_id, audited.action_type, audited.target_type, audited.target_id, audited.reason, audited.metadata],
        [ids.admin, 'user_status_changed', 'user', ids.bob, 'Repeated no-shows', { from: 'active', to: 'suspended' }],
      );
      assert.deepEqual(await h.rows(ids.bob, 'SELECT * FROM public.get_my_account_access()'), [
        { account_status: 'suspended', staff_role: null },
      ]);

      // New actions are refused for Bob...
      const another = await h.createRide();
      assert.equal(await sqlStateOf(h.join(ids.bob, ids.b)), 'VRU01');
      assert.equal(await sqlStateOf(h.createRide(ids.bob)), 'VRU01');
      assert.equal(await sqlStateOf(h.request(ids.bob, another)), 'VRU01');
      // ...and for anyone trying to give him a seat.
      assert.equal(await sqlStateOf(h.respond(ids.cara, pending, true)), 'VRU02');
      assert.equal(
        await h.ownerScalar('SELECT status FROM public.ride_requests WHERE id = $1', [pending]),
        'pending',
      );

      // What he already has keeps working: paying what he owes, leaving a community.
      assert.equal(await h.scalar(ids.bob, 'SELECT public.report_payment($1, $2)', [settling, 'cash']), 'payer_reported');
      assert.equal(await h.scalar(ids.bob, 'SELECT public.leave_community($1)', [ids.a]), 'left');
      assert.equal(await h.ownerScalar('SELECT count(*)::int FROM public.rides'), rideCount + 1);

      // Reinstated, he can act again.
      assert.equal(await h.setStatus(ids.admin, ids.bob, 'active', 'Appeal accepted'), 'active');
      assert.equal(await h.join(ids.bob, ids.a), 'active');
      assert.equal(await h.respond(ids.cara, pending, true), 'accepted');
    });

    it('refuses requests to a restricted host’s ride', async () => {
      const ride = await h.createRide();
      await h.setStatus(ids.admin, ids.cara, 'blocked');
      try {
        assert.equal(await sqlStateOf(h.request(ids.dave, ride)), 'VRU02');
      } finally {
        await h.setStatus(ids.admin, ids.cara, 'active', 'Unblocked');
      }
    });

    it('protects the admin’s own account and staff accounts, and validates input', async () => {
      assert.equal(await sqlStateOf(h.setStatus(ids.admin, ids.admin, 'suspended')), 'VRA05');
      assert.equal(await sqlStateOf(h.setStatus(ids.admin, ids.mod, 'suspended')), 'VRA05');
      assert.equal(await sqlStateOf(h.setStatus(ids.admin, ids.bob, 'deleted')), 'VRA03');
      assert.equal(await sqlStateOf(h.setStatus(ids.admin, ids.bob, 'suspended', '')), 'VRA03');
      assert.equal(await sqlStateOf(h.setStatus(ids.admin, randomUUID(), 'suspended')), 'VRA02');
    });

    it('searches users by name with LIKE wildcards treated literally, and exposes no private details', async () => {
      const found = await h.rows(ids.admin, `SELECT * FROM public.admin_list_users('100%_')`);
      assert.deepEqual(found.map((u) => u.display_name), ['Eve 100%_Real']);
      for (const wildcard of ['%', '_', '0%_r']) {
        assert.deepEqual(
          (await h.rows(ids.admin, 'SELECT display_name FROM public.admin_list_users($1)', [wildcard])).map(
            (u) => u.display_name,
          ),
          ['Eve 100%_Real'],
          wildcard,
        );
      }
      assert.deepEqual(await h.rows(ids.admin, `SELECT * FROM public.admin_list_users('0_%')`), []);
      assert.deepEqual(Object.keys(found[0]).sort(), [
        'account_status',
        'created_at',
        'display_name',
        'profile_photo_url',
        'staff_role',
        'user_id',
      ]);
      const staff = await h.rows(ids.admin, `SELECT display_name, staff_role FROM public.admin_list_users('mo')`);
      assert.deepEqual(staff, [{ display_name: 'Moderator Mo', staff_role: 'moderator' }]);
      await h.setStatus(ids.admin, ids.eve, 'blocked');
      assert.deepEqual(
        (await h.rows(ids.admin, `SELECT user_id FROM public.admin_list_users(null, 'blocked')`)).map((u) => u.user_id),
        [ids.eve],
      );
      const everyone = await h.rows(ids.admin, 'SELECT * FROM public.admin_list_users(null, null, 50)');
      const page = await h.rows(ids.admin, 'SELECT * FROM public.admin_list_users(null, null, 3, $1, $2)', [
        everyone[2].display_name,
        everyone[2].user_id,
      ]);
      assert.deepEqual(page.map((u) => u.user_id), everyone.slice(3, 6).map((u) => u.user_id));
      const text = JSON.stringify(everyone);
      assert.doesNotMatch(text, /@|\+91/);
    });
  });

  describe('reports', () => {
    let report;
    before(async () => {
      [{ id: report }] = await h.owner(
        `INSERT INTO public.reports (reporter_id, reported_user_id, reason, description)
         VALUES ($1, $2, 'no_show', 'Did not turn up') RETURNING id`,
        [ids.alice, ids.dave],
      );
    });

    it('lists reports with names only, and filters by status', async () => {
      const [row] = await h.rows(ids.mod, `SELECT * FROM public.admin_list_reports('open')`);
      assert.deepEqual(
        [row.report_id, row.reporter_name, row.reported_user_name, row.reason, row.status, row.resolved_at],
        [report, 'Alice Iyer', 'Dave Rao', 'no_show', 'open', null],
      );
      assert.deepEqual(await h.rows(ids.mod, `SELECT * FROM public.admin_list_reports('resolved')`), []);
      assert.doesNotMatch(JSON.stringify(row), /@|\+91/);
    });

    it('moves open -> reviewing -> resolved, audited once per change, and final after', async () => {
      const audit = await h.auditCount();
      const update = (status, reason = 'Spoke to both riders') =>
        h.scalar(ids.mod, 'SELECT public.admin_update_report($1, $2, $3)', [report, status, reason]);
      assert.equal(await sqlStateOf(update('open')), 'VRA03');
      assert.equal(await update('reviewing'), 'reviewing');
      assert.equal(await update('reviewing'), 'reviewing');
      assert.equal(await update('resolved'), 'resolved');
      assert.equal(await sqlStateOf(update('dismissed')), 'VRA04');
      assert.equal(await sqlStateOf(update('reviewing')), 'VRA04');
      assert.equal(await h.auditCount(), audit + 2);
      assert.deepEqual((await h.lastAudit()).metadata, { from: 'reviewing', to: 'resolved' });
      assert.ok(await h.ownerScalar('SELECT resolved_at FROM public.reports WHERE id = $1', [report]));
      assert.equal(
        await sqlStateOf(h.call(ids.mod, 'SELECT public.admin_update_report($1, $2, $3)', [randomUUID(), 'resolved', 'x'])),
        'VRA02',
      );
    });
  });

  describe('audit log', () => {
    it('is append-only, even for the database owner', async () => {
      assert.equal(await sqlStateOf(db.query(`UPDATE public.admin_actions SET reason = 'edited'`)), 'VRA07');
      assert.equal(await sqlStateOf(db.query('DELETE FROM public.admin_actions')), 'VRA07');
    });

    it('records nothing when the surrounding transaction rolls back', async () => {
      const audit = await h.auditCount();
      await assert.rejects(
        asCaller(db, ids.admin, async (tx) => {
          await tx.query('SELECT public.admin_set_user_status($1, $2, $3)', [ids.dave, 'suspended', 'Testing']);
          throw new Error('client gave up');
        }),
        /client gave up/,
      );
      assert.equal(await h.auditCount(), audit);
      assert.equal(await h.ownerScalar('SELECT status FROM public.profiles WHERE id = $1', [ids.dave]), 'active');
    });

    it('lists actions newest first with actor and target names, filtered and paged', async () => {
      const all = await h.rows(ids.mod, 'SELECT * FROM public.admin_list_actions(null, null, 50)');
      assert.ok(all.length >= 10);
      for (let i = 1; i < all.length; i += 1) {
        assert.ok(all[i - 1].created_at >= all[i].created_at);
      }
      const forBob = await h.rows(ids.mod, `SELECT * FROM public.admin_list_actions('user', $1)`, [ids.bob]);
      assert.deepEqual(forBob.map((a) => [a.admin_name, a.target_label, a.metadata.to]), [
        ['Admin Ana', 'Bob Mehta', 'active'],
        ['Admin Ana', 'Bob Mehta', 'suspended'],
      ]);
      const approval = all.find((a) => a.action_type === 'membership_approved' && a.admin_name === 'Moderator Mo');
      assert.equal(approval.target_label, 'Alice Iyer · Beta');
      assert.ok(all.some((a) => a.target_type === 'report' && a.target_label === 'Report about Dave Rao'));
      const page2 = await h.rows(ids.mod, 'SELECT * FROM public.admin_list_actions(null, null, 3, $1, $2)', [
        all[2].created_at,
        all[2].action_id,
      ]);
      assert.deepEqual(page2.map((a) => a.action_id), all.slice(3, 6).map((a) => a.action_id));
    });
  });
});
