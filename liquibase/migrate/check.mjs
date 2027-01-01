// Step 1 of a move (docs/AWS_MIGRATION.md): what the source is, and anything that would not
// move. Read only. With TARGET_DATABASE_URL set it also checks that the target is ready.
//   SOURCE_DATABASE_URL=... [TARGET_DATABASE_URL=...] node liquibase/migrate/check.mjs
import {
  assertSafeTarget,
  assertSameSchema,
  AUTH_TABLES,
  connectionFrom,
  ident,
  MigrationError,
  publicTables,
  query,
  runAsScript,
  SEEDED_TABLES,
} from './common.mjs';

const one = async (connection, sql) => (await query(connection, sql))[0];

/** Names of target tables that already hold rows (seeded tables left out). */
export async function filledTables(target) {
  const tables = (await publicTables(target)).filter((table) => !SEEDED_TABLES.includes(table.name));
  const parts = [
    ...tables.map((table) => ['public', table.name]),
    ...AUTH_TABLES.map((table) => ['auth', table.name]),
  ].map(
    ([schema, name]) =>
      `SELECT '${schema}.${name}' AS name WHERE EXISTS (SELECT 1 FROM ${schema}.${ident(name)})`,
  );
  return (await query(target, parts.join(' UNION ALL '))).map((row) => row.name);
}

/** Findings on the source that need a decision before a move. Names and counts only. */
export async function findBlockers(source) {
  const found = [];
  const outside = await query(
    source,
    `SELECT p.proname AS name FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname NOT LIKE 'platform\\_%'
       AND p.prorettype <> 'event_trigger'::regtype
       AND replace(p.prosrc, 'auth.uid()', '') ~ '\\m(auth|realtime|vault|net|cron|storage|extensions)\\.[a-z]' ORDER BY 1`,
  );
  if (outside.length > 0) found.push(`Functions outside platform_* use Supabase objects: ${outside.map((r) => r.name).join(', ')}`);
  const types = await query(
    source,
    `SELECT DISTINCT c.relname || '.' || a.attname AS name FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid JOIN pg_type t ON t.oid = a.atttypid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
       AND t.typnamespace <> 'pg_catalog'::regnamespace`,
  );
  if (types.length > 0) found.push(`Columns use types from an extension or another schema: ${types.map((r) => r.name).join(', ')}`);
  const keyless = await query(
    source,
    `SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND c.relname NOT LIKE 'databasechangelog%'
       AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary)`,
  );
  if (keyless.length > 0) found.push(`Tables without a primary key (needed for continuous replication): ${keyless.map((r) => r.name).join(', ')}`);
  const lost = await one(
    source,
    `SELECT count(*)::int AS n FROM public.profiles p
     WHERE NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = p.id AND i.provider = 'google')
       AND NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p.id)`,
  );
  if (lost.n > 0) found.push(`${lost.n} profile(s) have no Google identity, so they could not sign in to the same account`);
  return found;
}

runAsScript(import.meta.url, async () => {
  const source = connectionFrom('SOURCE_DATABASE_URL');
  const info = await one(
    source,
    `SELECT current_setting('server_version') AS version, pg_size_pretty(pg_database_size(current_database())) AS size,
       (SELECT count(*)::int FROM public.databasechangelog) AS changesets,
       (SELECT count(*)::int FROM public.profiles) AS profiles,
       (SELECT string_agg(extname || ' ' || extversion, ', ' ORDER BY extname) FROM pg_extension) AS extensions`,
  );
  console.log(`Source: PostgreSQL ${info.version}, ${info.size}, ${info.changesets} changesets, ${info.profiles} profiles`);
  console.log(`Extensions: ${info.extensions}`);
  const problems = await findBlockers(source);

  if (process.env.TARGET_DATABASE_URL) {
    const target = connectionFrom('TARGET_DATABASE_URL');
    assertSafeTarget(source, target);
    const at = await one(
      target,
      `SELECT current_setting('server_version') AS version, current_setting('server_version_num')::int AS num,
         to_regclass('public.databasechangelog') IS NOT NULL AS ready,
         has_parameter_privilege('session_replication_role', 'SET') AS can_copy`,
    );
    console.log(`Target: PostgreSQL ${at.version}`);
    const major = Number(info.version.split('.')[0]);
    if (Math.floor(at.num / 10000) < major) problems.push(`The target's PostgreSQL is older than the source's (${major})`);
    if (!at.can_copy) problems.push('The target user may not set session_replication_role, which copy.mjs needs');
    if (!at.ready) {
      problems.push('The target has no VROAM tables yet: run compat/standard-postgres.sql, then Liquibase update');
    } else {
      try {
        await assertSameSchema(source, target);
      } catch (error) {
        if (!(error instanceof MigrationError)) throw error;
        problems.push(error.message);
      }
      const filled = await filledTables(target);
      if (filled.length > 0) problems.push(`The target already has data in: ${filled.join(', ')}`);
    }
  }
  for (const problem of problems) console.log(`NOT READY: ${problem}`);
  if (problems.length === 0) console.log('Ready: nothing found that would stop a move.');
  return problems.length === 0;
});
