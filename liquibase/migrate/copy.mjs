// Step 2 of a move (docs/AWS_MIGRATION.md): copies the data into a new, empty database that
// Liquibase has already built. Stop writes to the source first (maintenance window).
//   SOURCE_DATABASE_URL=... TARGET_DATABASE_URL=... node liquibase/migrate/copy.mjs
//
// The source is read in one read-only transaction, so every table is from the same moment.
// The target is written in one transaction: it gets everything or nothing. Rows go straight
// from one psql to the other and are never written to disk or shown. User ids are unchanged.
import { filledTables } from './check.mjs';
import {
  assertSafeTarget,
  assertSameSchema,
  AUTH_TABLES,
  connectionFrom,
  ident,
  literal,
  MigrationError,
  psql,
  publicTables,
  query,
  runAsScript,
  SEEDED_TABLES,
} from './common.mjs';

/** Copies everything; returns the number of tables. Throws, leaving the target empty, on any problem. */
export async function copyDatabase(source, target) {
  assertSafeTarget(source, target);
  await assertSameSchema(source, target);
  const filled = await filledTables(target);
  if (filled.length > 0) throw new MigrationError(`The target already has data in: ${filled.join(', ')}. Use a new, empty database.`);

  const tables = [
    ...AUTH_TABLES.map((table) => ({ ...table, schema: 'auth' })),
    ...(await publicTables(source)).map((table) => ({ ...table, schema: 'public' })),
  ];
  const sequences = await query(
    source,
    `SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`,
  );

  const reader = psql(source);
  const writer = psql(target);
  const readerDone = reader.done;
  const writerDone = writer.done;
  // Both are awaited below; this only stops an early failure from being "unhandled".
  readerDone.catch(() => undefined);
  writerDone.catch(() => undefined);
  reader.child.stdout.on('error', () => undefined);

  // Triggers and foreign keys already did their work on the source: running them again would,
  // for example, add every ride's creator twice. verify.mjs checks the links afterwards.
  writer.child.stdin.write('BEGIN;\nSET LOCAL session_replication_role = replica;\n');
  for (const name of SEEDED_TABLES) writer.child.stdin.write(`DELETE FROM public.${ident(name)};\n`);

  const script = ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;', 'SET LOCAL row_security = off;'];
  for (const { schema, name, columns } of tables) {
    const table = `${schema}.${ident(name)}`;
    const list = columns.map(ident).join(', ');
    // The source's psql prints a COPY ... FROM STDIN block that the target's psql runs.
    script.push(`\\qecho 'COPY ${table} (${list}) FROM STDIN;'`, `COPY (SELECT ${list} FROM ${table}) TO STDOUT;`, `\\qecho '\\\\.'`);
  }
  for (const { name } of sequences) {
    script.push(
      `SELECT format('SELECT setval(%L, %s, %L);', ${literal(`public.${ident(name)}`)}, last_value, is_called) FROM public.${ident(name)};`,
    );
  }
  script.push('COMMIT;', '');
  reader.child.stdout.pipe(writer.child.stdin, { end: false });
  reader.child.stdin.end(script.join('\n'));

  try {
    // If the target refuses something first, stop reading.
    await Promise.race([readerDone, writerDone.then(() => new Promise(() => undefined))]);
  } catch (error) {
    // Without COMMIT the target keeps nothing.
    reader.child.kill();
    writer.child.kill();
    throw error;
  }
  writer.child.stdin.end('COMMIT;\n');
  await writerDone;
  return tables.length;
}

runAsScript(import.meta.url, async () => {
  const count = await copyDatabase(connectionFrom('SOURCE_DATABASE_URL'), connectionFrom('TARGET_DATABASE_URL'));
  console.log(`Copied ${count} tables. Now run: node liquibase/migrate/verify.mjs`);
});
