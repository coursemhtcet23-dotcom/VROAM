// Step 3 of a move (docs/AWS_MIGRATION.md): proves that the target holds the same data and
// the same access rules as the source. Read only on both. Any difference stops the move.
//   SOURCE_DATABASE_URL=... TARGET_DATABASE_URL=... node liquibase/migrate/verify.mjs
//
// Shows table names, counts and money totals, never a row.
import {
  assertSafeTarget,
  assertSameSchema,
  AUTH_TABLES,
  connectionFrom,
  ident,
  literal,
  publicTables,
  query,
  runAsScript,
} from './common.mjs';

/** One row per table: its row count and a fingerprint of every value in it, in any order. */
const fingerprints = (connection, tables) =>
  query(
    connection,
    tables
      .map(({ schema, name, columns }) => {
        const row = `md5(jsonb_build_array(${columns.map((c) => `t.${ident(c)}`).join(', ')})::text)`;
        return `SELECT ${literal(`${schema}.${name}`)} AS name, count(*)::text AS rows,
          COALESCE(sum(('x' || left(h, 16))::bit(64)::bigint::numeric), 0)::text || '/' ||
          COALESCE(sum(('x' || right(h, 16))::bit(64)::bigint::numeric), 0)::text AS print
          FROM (SELECT ${row} AS h FROM ${schema}.${ident(name)} t) hashed`;
      })
      .join(' UNION ALL '),
  );

const totals = (connection) =>
  query(
    connection,
    `SELECT 'rides' AS name, count(*)::text AS total FROM public.rides
     UNION ALL SELECT 'fares (INR)', COALESCE(sum(actual_fare), 0)::text FROM public.ride_fares
     UNION ALL SELECT 'fare shares (INR)', COALESCE(sum(amount), 0)::text FROM public.fare_shares
     UNION ALL SELECT 'payments ' || p.status || ' (INR)', sum(s.amount)::text
       FROM public.payments p JOIN public.fare_shares s ON s.id = p.fare_share_id GROUP BY p.status
     ORDER BY 1`,
  );

/** Policies, row-level security, triggers, functions and what the app's roles may do. */
const accessRules = (connection) =>
  query(
    connection,
    `SELECT 'policy' AS kind, schemaname || '.' || tablename || ': ' || policyname AS name,
            md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check)) AS value
     FROM pg_policies WHERE schemaname = 'public' OR (schemaname = 'realtime' AND policyname LIKE 'ride\\_chat\\_%')
     UNION ALL
     SELECT 'row-level security', c.relname, c.relrowsecurity::text || c.relforcerowsecurity::text
     FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname NOT LIKE 'databasechangelog%'
     UNION ALL
     SELECT 'trigger', c.relname || ': ' || t.tgname, t.tgenabled::text || md5(pg_get_triggerdef(t.oid))
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
     UNION ALL
     SELECT 'function', p.oid::regprocedure::text, md5(p.prosrc) || p.prosecdef::text || COALESCE(p.proconfig::text, '')
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'event_trigger'::regtype
       -- A move replaces these (changelog 024).
       AND p.proname NOT LIKE 'platform\\_%'
     UNION ALL
     SELECT 'call right of ' || r.role, p.oid::regprocedure::text, has_function_privilege(r.role, p.oid, 'EXECUTE')::text
     FROM pg_proc p CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(role)
     WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'event_trigger'::regtype
     UNION ALL
     SELECT x.priv || ' right of ' || r.role, c.relname || '.' || a.attname, has_column_privilege(r.role, c.oid, a.attnum, x.priv)::text
     FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(role) CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE')) AS x(priv)
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname NOT LIKE 'databasechangelog%'`,
  );

const sequences = (connection) =>
  query(connection, `SELECT sequencename AS name, COALESCE(last_value, 0)::text AS value FROM pg_sequences WHERE schemaname = 'public'`);

/** Foreign keys whose rows point at nothing (the copy doesn't check them). */
async function brokenLinks(target) {
  const keys = await query(
    target,
    `SELECT k.conname AS name, k.conrelid::regclass::text AS child, k.confrelid::regclass::text AS parent,
       (SELECT json_agg(a.attname ORDER BY u.n) FROM unnest(k.conkey) WITH ORDINALITY u(num, n)
          JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.num) AS child_columns,
       (SELECT json_agg(a.attname ORDER BY u.n) FROM unnest(k.confkey) WITH ORDINALITY u(num, n)
          JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = u.num) AS parent_columns
     FROM pg_constraint k WHERE k.contype = 'f' AND k.connamespace IN ('public'::regnamespace, 'auth'::regnamespace)`,
  );
  const parts = keys.map((key) => {
    const match = key.child_columns.map((c, i) => `p.${ident(key.parent_columns[i])} = c.${ident(c)}`).join(' AND ');
    const filled = key.child_columns.map((c) => `c.${ident(c)} IS NOT NULL`).join(' AND ');
    return `SELECT ${literal(`${key.child}: ${key.name}`)} AS name, count(*)::int AS n FROM ${key.child} c
            WHERE ${filled} AND NOT EXISTS (SELECT 1 FROM ${key.parent} p WHERE ${match})`;
  });
  return (await query(target, parts.join(' UNION ALL '))).filter((row) => row.n > 0);
}

const compare = (label, from, to, valueOf) => {
  const key = (row) => (row.kind ? `${row.kind} ${row.name}` : row.name);
  const left = new Map(from.map((row) => [key(row), valueOf(row)]));
  const right = new Map(to.map((row) => [key(row), valueOf(row)]));
  return [...new Set([...left.keys(), ...right.keys()])]
    .filter((name) => left.get(name) !== right.get(name))
    .map((name) =>
      !right.has(name) ? `${label} ${name}: missing on the target`
      : !left.has(name) ? `${label} ${name}: only on the target`
      : `${label} ${name}: different`,
    );
};

/** Compares both databases; `differences` is empty only when everything matches. */
export async function verifyDatabase(source, target) {
  assertSafeTarget(source, target);
  const changesetCount = await assertSameSchema(source, target);
  const tables = [
    ...AUTH_TABLES.map((table) => ({ ...table, schema: 'auth' })),
    ...(await publicTables(source)).map((table) => ({ ...table, schema: 'public' })),
  ];
  const both = (read) => Promise.all([read(source), read(target)]);
  const [fromPrints, toPrints] = await both((c) => fingerprints(c, tables));
  const [fromTotals, toTotals] = await both(totals);
  const [fromRules, toRules] = await both(accessRules);
  const [fromSequences, toSequences] = await both(sequences);

  const rowCounts = new Map(toPrints.map((row) => [row.name, row.rows]));
  const differences = [
    ...fromPrints
      .filter((row) => rowCounts.get(row.name) !== row.rows)
      .map((row) => `table ${row.name}: ${row.rows} rows on the source, ${rowCounts.get(row.name) ?? 0} on the target`),
    ...compare('table', fromPrints, toPrints, (row) => row.print).filter(
      (text) => text.endsWith(': different') && !fromPrints.some((row) => text === `table ${row.name}: different` && rowCounts.get(row.name) !== row.rows),
    ),
    ...compare('total', fromTotals, toTotals, (row) => row.total),
    ...compare('access rule', fromRules, toRules, (row) => row.value),
    ...compare('sequence', fromSequences, toSequences, (row) => row.value),
    ...(await brokenLinks(target)).map((row) => `link ${row.name}: ${row.n} row(s) point at nothing`),
  ];
  return { differences, changesets: changesetCount, tables: fromPrints, totals: toTotals, rules: fromRules.length };
}

runAsScript(import.meta.url, async () => {
  const result = await verifyDatabase(connectionFrom('SOURCE_DATABASE_URL'), connectionFrom('TARGET_DATABASE_URL'));
  const rows = result.tables.reduce((sum, table) => sum + Number(table.rows), 0);
  console.log(`Compared ${result.changesets} changesets, ${result.tables.length} tables (${rows} rows) and ${result.rules} access rules.`);
  for (const { name, total } of result.totals) console.log(`  ${name}: ${total}`);
  for (const difference of result.differences) console.log(`DIFFERENT: ${difference}`);
  console.log(result.differences.length === 0 ? 'Verified: the target matches the source.' : 'STOP: do not switch to the target.');
  return result.differences.length === 0;
});
