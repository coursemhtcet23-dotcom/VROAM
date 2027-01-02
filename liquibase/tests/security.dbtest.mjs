// Task 12: whole-schema privilege review after every changeset. These are allowlists on
// purpose: a new table, grant, policy or client function fails here until someone reviews
// it and adds it, so access can't widen by accident. Run with `npm run test:db`.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { applyChangesets, createDatabase, loadChangesets, rollbackChangesets, sqlStateOf } from './harness.mjs';

const changesets = loadChangesets();
const task12 = changesets.filter((cs) => cs.file.endsWith('013-release-hardening.sql'));

// Tables a signed-in user may SELECT directly; RLS policies limit each to the user's own rows.
const AUTHENTICATED_SELECT_TABLES = [
  'community_members',
  'profiles',
  'ride_communities',
  'ride_members',
  'rides',
  'user_private_details',
];

// Tables a signed-in user may SELECT only some columns of (same row policies). Communities
// since Task 03 (changelog 004). VROAM-18: requesters' pins and the sharing-notice flag are
// read only through functions.
const AUTHENTICATED_COLUMN_SELECT = {
  communities: [
    'access_type',
    'created_at',
    'description',
    'id',
    'logo_url',
    'name',
    'status',
    'type',
    'updated_at',
  ],
  ride_requests: [
    'client_request_id',
    'destination',
    'id',
    'origin',
    'requested_at',
    'responded_at',
    'ride_id',
    'status',
    'user_id',
  ],
};

// Every function a signed-in client may call (as PostgREST RPC). Everything else is internal.
const CLIENT_FUNCTIONS = [
  'accept_ride_chat_terms',
  'admin_archive_community',
  'admin_create_community',
  'admin_decide_membership',
  'admin_get_report_chat_context',
  'admin_hide_ride_message',
  'admin_list_actions',
  'admin_list_communities',
  'admin_list_membership_requests',
  'admin_list_reports',
  'admin_list_users',
  'admin_set_user_status',
  'admin_update_community',
  'admin_update_report',
  'cancel_payment',
  'cancel_ride',
  'complete_my_onboarding',
  'complete_ride',
  'confirm_meter_due',
  'confirm_payment',
  'correct_meter_stop',
  'count_my_completed_rides',
  'count_my_unread_notifications',
  'create_ride',
  'create_ride_with_locations',
  'delete_my_account',
  'dispute_meter_due',
  'dispute_payment',
  'finalize_ride_fare',
  'finish_meter_ride',
  'get_meter_qr',
  'get_meter_ride',
  'get_my_account_access',
  'get_my_account_deletion',
  'get_my_join_request',
  'get_my_payment',
  'get_my_ride',
  'get_my_ride_membership',
  'get_payment_qr',
  'get_ride',
  'get_ride_cab_locations',
  'get_ride_chat_summary',
  'get_ride_fare',
  'get_ride_locations',
  'get_settlement',
  'hand_over_collector',
  'is_active_community_member',
  'join_community',
  'leave_community',
  'leave_ride',
  'list_communities',
  'list_community_rides',
  'list_my_blocked_users',
  'list_my_communities',
  'list_my_notifications',
  'list_my_payment_history',
  'list_my_ride_payments',
  'list_my_rides',
  'list_popular_places',
  'list_ride_members',
  'list_ride_messages',
  'list_ride_requests',
  'list_ride_rider_locations',
  'mark_all_notifications_read',
  'mark_notification_read',
  'mark_ride_chat_read',
  'note_uber_opened',
  'preview_ride_fare',
  'propose_collector',
  'record_meter_stop',
  'register_my_push_device',
  'remove_ride_member',
  'report_meter_due',
  'report_payment',
  'report_ride_chat',
  'request_to_join',
  'request_to_join_with_cab_notice',
  'request_to_join_with_locations',
  'request_to_join_with_shared_locations',
  'respond_to_collector_role',
  'respond_to_join_request',
  'save_my_setup_details',
  'send_ride_message',
  'set_fare_flow',
  'set_in_auto',
  'set_live_viewing',
  'set_my_phone',
  'set_my_push_enabled',
  'set_my_upi_id',
  'set_ride_chat_muted',
  'set_ride_chat_viewing',
  'set_user_blocked',
  'start_meter_upi_payment',
  'start_ride',
  'start_ride_with_meter',
  'start_upi_payment',
  'take_over_collector',
  'unregister_my_push_device',
  'upsert_my_profile',
  'withdraw_join_request',
  'withdraw_meter_report',
];

// Changelog 001 is immutable and its trigger functions keep the default EXECUTE grant.
// PostgreSQL refuses to call a trigger function directly, so the grant is not a way in.
const TRIGGER_FUNCTIONS_WITH_DEFAULT_GRANT = [
  'add_creator_as_ride_member',
  'ensure_ride_has_audience',
  'normalize_user_private_details',
  'set_updated_at',
];

describe('whole-schema privileges after every changeset', () => {
  let db;
  const rows = async (sql, params) => (await db.query(sql, params)).rows;

  before(async () => {
    db = await createDatabase();
    await applyChangesets(db, changesets);
  });
  after(() => db.close());

  it('turns on Row Level Security for every public table', async () => {
    const off = await rows(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity`,
    );
    assert.deepEqual(off, []);
    const views = await rows(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')`);
    assert.deepEqual(views, [], 'a view would bypass RLS unless reviewed');
  });

  it('gives the signed-out role no table privilege at all', async () => {
    const granted = await rows(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`,
    );
    assert.deepEqual(granted, []);
  });

  it('lets signed-in users write no table directly and read only the reviewed tables', async () => {
    const writable = await rows(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')`,
    );
    assert.deepEqual(writable, [], 'every write goes through a reviewed function');
    const readable = await rows(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND has_table_privilege('authenticated', c.oid, 'SELECT') ORDER BY 1`,
    );
    assert.deepEqual(
      readable.map((r) => r.relname),
      AUTHENTICATED_SELECT_TABLES,
    );
    const columnReadable = await rows(
      `SELECT c.relname, a.attname FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
         AND has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
       ORDER BY 1, 2`,
    );
    const byTable = {};
    for (const r of columnReadable) (byTable[r.relname] ??= []).push(r.attname);
    assert.deepEqual(byTable, AUTHENTICATED_COLUMN_SELECT);
    const columnWritable = await rows(
      `SELECT c.relname, a.attname FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE n.nspname = 'public' AND c.relname IN ('rides', 'ride_requests', 'ride_members')
         AND has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT,UPDATE,REFERENCES')`,
    );
    assert.deepEqual(columnWritable, [], 'no column-level write on ride tables either');
  });

  it('has no policy for the signed-out or PUBLIC role, and every readable table has an own-row policy', async () => {
    const policies = await rows(`SELECT tablename, policyname, roles::text AS roles FROM pg_policies WHERE schemaname = 'public'`);
    assert.deepEqual(
      policies.filter((p) => p.roles !== '{authenticated}'),
      [],
    );
    const withSelectPolicy = new Set(
      (await rows(`SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('SELECT', 'ALL')`)).map(
        (r) => r.tablename,
      ),
    );
    for (const table of [...AUTHENTICATED_SELECT_TABLES, ...Object.keys(AUTHENTICATED_COLUMN_SELECT)]) {
      assert.ok(withSelectPolicy.has(table), table);
    }
  });

  it('pins search_path on every SECURITY DEFINER function', async () => {
    const unpinned = await rows(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef
         AND NOT coalesce('search_path=""' = ANY (p.proconfig), false)`,
    );
    assert.deepEqual(unpinned, []);
  });

  it('lets the signed-out role call no function except the immutable trigger functions', async () => {
    const callable = await rows(
      `SELECT p.proname, pg_get_function_result(p.oid) AS result FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE') ORDER BY 1`,
    );
    assert.deepEqual(
      callable.map((r) => r.proname),
      TRIGGER_FUNCTIONS_WITH_DEFAULT_GRANT,
    );
    for (const fn of callable) assert.equal(fn.result, 'trigger', fn.proname);
  });

  it('lets signed-in users call exactly the reviewed client functions', async () => {
    const callable = await rows(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND pg_get_function_result(p.oid) <> 'trigger' ORDER BY 1`,
    );
    assert.deepEqual(
      callable.map((r) => r.proname),
      CLIENT_FUNCTIONS,
    );
  });

  it('refuses every client function to a signed-out caller', async () => {
    const fns = await rows(
      `SELECT p.proname, coalesce((SELECT string_agg('NULL::' || format_type(t, NULL), ', ' ORDER BY i)
         FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(t, i)), '') AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = ANY ($1)`,
      [CLIENT_FUNCTIONS],
    );
    assert.equal(fns.length, CLIENT_FUNCTIONS.length);
    for (const fn of fns) {
      const state = await sqlStateOf(
        db.transaction(async (tx) => {
          await tx.exec('SET LOCAL ROLE anon');
          await tx.query(`SELECT public.${fn.proname}(${fn.args})`);
        }),
      );
      assert.equal(state, '42501', fn.proname);
    }
  });

  it('never marks a UPI ID or phone number verified from any database function', async () => {
    const mentions = await rows(
      `SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosrc ~ '(upi|phone)_verified_at'`,
    );
    for (const fn of mentions) {
      const assignments = [...fn.prosrc.matchAll(/(upi|phone)_verified_at\s*(:=|=)\s*([^;,\n]+)/gi)];
      for (const match of assignments) assert.match(match[3].trim(), /^NULL\b/i, `${fn.proname}: ${match[0]}`);
    }
  });
});

describe('changelog 013 round trip', () => {
  let db;
  before(async () => {
    db = await createDatabase();
  });
  after(() => db.close());

  const ratingsAccess = async () =>
    (
      await db.query(
        `SELECT has_table_privilege('anon', 'public.ratings', 'SELECT,INSERT,UPDATE,DELETE') AS anon,
                has_table_privilege('authenticated', 'public.ratings', 'SELECT,INSERT,UPDATE,DELETE') AS auth`,
      )
    ).rows[0];

  it('revokes the ratings grants, restores them on rollback, and re-applies', async () => {
    assert.deepEqual(
      task12.map((cs) => cs.id),
      ['vroam:042-revoke-ratings-client-privileges'],
    );
    await applyChangesets(db, changesets);
    assert.deepEqual(await ratingsAccess(), { anon: false, auth: false });
    await rollbackChangesets(db, task12);
    assert.deepEqual(await ratingsAccess(), { anon: true, auth: true });
    await applyChangesets(db, task12);
    assert.deepEqual(await ratingsAccess(), { anon: false, auth: false });
  });
});
