// VROAM-26: the Supabase-only actions behind public.platform_* (changelog 024), and the
// changelogs on a standard PostgreSQL that got only compat/standard-postgres.sql.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  applyChangesets,
  createDatabase,
  loadChangesets,
  rollbackChangesets,
  sqlStateOf,
  STANDARD_POSTGRES,
} from './harness.mjs';

const changesets = loadChangesets();
const first = changesets.findIndex((cs) => cs.file.endsWith('024-platform-functions.sql'));
const own = changesets.slice(first);
const ALICE = '00000000-0000-4000-8000-0000000000c2';
const RIDE = '00000000-0000-4000-8000-0000000000d1';

/** Every public function's definition and grants, to compare before and after. */
const functionSnapshot = async (db) =>
  (
    await db.query(`SELECT p.oid::regprocedure::text AS name, pg_get_functiondef(p.oid) AS def, p.proacl::text AS acl
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`)
  ).rows;
const withoutComments = (rows) =>
  rows.map((r) => ({ ...r, def: r.def.replace(/^\s*--.*\n/gm, '').replace(/\n\s*\n/g, '\n') }));

describe('changelog 024 round trip', () => {
  it('applies, rolls back to exactly the functions before it, and re-applies', async () => {
    const db = await createDatabase();
    await applyChangesets(db, changesets.slice(0, first));
    const before024 = await functionSnapshot(db);
    await applyChangesets(db, own);
    const applied = await functionSnapshot(db);
    await rollbackChangesets(db, own);
    assert.deepEqual(withoutComments(await functionSnapshot(db)), withoutComments(before024));
    await applyChangesets(db, own);
    assert.deepEqual(await functionSnapshot(db), applied);
    await db.close();
  });
});

describe('platform functions (changelog 024)', () => {
  let db;
  const rows = async (sql, params) => (await db.query(sql, params)).rows;

  before(async () => {
    db = await createDatabase();
    // As on a Supabase project where service_role gets every new function by default.
    await db.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role');
    await applyChangesets(db, changesets);
    await db.query(
      `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, 'alice@example.invalid', '{"name":"Alice"}')`,
      [ALICE],
    );
  });
  after(() => db.close());

  it('cannot be called by the app or the Edge Functions', async () => {
    const callable = await rows(
      `SELECT p.proname, r.rolname FROM pg_proc p
       CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'platform\\_%'
         AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')`,
    );
    assert.deepEqual(callable, []);
    const names = await rows(
      `SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'platform\\_%' ORDER BY 1`,
    );
    assert.deepEqual(
      names.map((r) => r.proname),
      ['platform_call_push_sender', 'platform_clear_sign_in', 'platform_secret', 'platform_send_live_signal'],
    );
  });

  it('are the only functions that use Supabase objects, apart from auth.uid()', async () => {
    const found = await rows(
      `SELECT p.proname FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
         AND replace(p.prosrc, 'auth.uid()', '') ~ '\\m(auth|realtime|vault|net|cron|storage|extensions)\\.[a-z]'
       ORDER BY 1`,
    );
    assert.deepEqual(
      found.map((r) => r.proname),
      ['platform_call_push_sender', 'platform_clear_sign_in', 'platform_secret', 'platform_send_live_signal'],
    );
  });

  it('sends chat and live signals with the same channel and payload as before', async () => {
    await db.exec('DELETE FROM realtime.messages');
    await db.query(`SELECT public.ride_chat_signal_user($1, $2, 'message', 7)`, [ALICE, RIDE]);
    await db.query(`SELECT public.live_signal($1, 'ride', jsonb_build_object('rideId', $2::text))`, [ALICE, RIDE]);
    assert.deepEqual(
      await rows('SELECT topic, extension, event, private, payload FROM realtime.messages ORDER BY id'),
      [
        { topic: `ride-chat-user:${ALICE}`, extension: 'broadcast', event: 'message', private: true, payload: { rideId: RIDE, seq: 7 } },
        { topic: `ride-chat-user:${ALICE}`, extension: 'broadcast', event: 'ride', private: true, payload: { rideId: RIDE } },
      ],
    );
  });

  it('finds no secret and sends no push without Vault and pg_net', async () => {
    assert.deepEqual(await rows(`SELECT public.platform_secret('push_dispatch_key') AS s`), [{ s: null }]);
    await db.query(`SELECT public.request_push_dispatch('sweep')`);
  });

  it('clears the sign-in data but keeps the user id', async () => {
    await db.query(
      `INSERT INTO auth.identities (user_id, provider, provider_id, identity_data) VALUES ($1, 'google', 'made-up-sub', '{}')`,
      [ALICE],
    );
    await db.query('SELECT public.platform_clear_sign_in($1)', [ALICE]);
    assert.deepEqual(
      await rows(`SELECT id, email, raw_user_meta_data, banned_until = 'infinity' AS banned FROM auth.users`),
      [{ id: ALICE, email: null, raw_user_meta_data: {}, banned: true }],
    );
    assert.deepEqual(await rows('SELECT 1 FROM auth.identities'), []);
  });
});

describe('a project without Supabase’s default grants', () => {
  it('ends up with the same access as one with them', async () => {
    const access = async (defaultGrants) => {
      const db = await createDatabase({ defaultGrants });
      await applyChangesets(db, changesets);
      const { rows } = await db.query(`
        SELECT r.rolname AS role, 'function' AS kind, p.oid::regprocedure::text AS name FROM pg_proc p
        CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
        WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
          AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')
        UNION ALL
        SELECT r.rolname, priv, c.relname || '.' || a.attname FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
        CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE')) AS x(priv)
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND has_column_privilege(r.rolname, c.oid, a.attnum, priv)
        ORDER BY 1, 2, 3`);
      await db.close();
      return rows;
    };
    assert.deepEqual(await access(false), await access(true));
  });
});

describe('compat/standard-postgres.sql', () => {
  it('refuses a database that already has Supabase’s schemas', async () => {
    const db = await createDatabase();
    assert.equal(await sqlStateOf(db.exec(STANDARD_POSTGRES)), 'P0001');
    await db.close();
  });
});
