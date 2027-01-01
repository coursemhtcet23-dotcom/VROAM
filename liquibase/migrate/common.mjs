// Shared by check.mjs, copy.mjs and verify.mjs (VROAM-26, docs/AWS_MIGRATION.md). Uses only
// Node and psql. Connections come from the environment and never appear in the process list,
// the output or an error. Nothing here prints a row's contents.
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A problem to show the operator as it is. */
export class MigrationError extends Error {}

const SUPABASE_HOST = /(^|\.)supabase\.(co|com|net)$/i;

/** Reads a postgresql:// address from the environment into psql's own variables. */
export function connectionFrom(name, env = process.env) {
  const value = env[name];
  if (!value) throw new MigrationError(`Set ${name} to a postgresql:// address (in the terminal only).`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new MigrationError(`${name} is not a valid postgresql:// address.`);
  }
  if (!/^postgres(ql)?:$/.test(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2) {
    throw new MigrationError(`${name} must look like postgresql://user:password@host:5432/database?sslmode=require.`);
  }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  const sslmode = url.searchParams.get('sslmode') ?? (local ? 'prefer' : 'require');
  if (!local && !['require', 'verify-ca', 'verify-full'].includes(sslmode)) {
    throw new MigrationError(`${name} must use sslmode=require (or stricter).`);
  }
  return {
    name,
    host: url.hostname,
    vars: {
      PGHOST: url.hostname,
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGSSLMODE: sslmode,
      ...(url.searchParams.get('sslrootcert') ? { PGSSLROOTCERT: url.searchParams.get('sslrootcert') } : {}),
    },
  };
}

/** The target may never be Supabase, nor the source itself. */
export function assertSafeTarget(source, target) {
  if (SUPABASE_HOST.test(target.host)) {
    throw new MigrationError('TARGET_DATABASE_URL is a Supabase project. These scripts only write to a new, non-Supabase database.');
  }
  const same = ['PGHOST', 'PGPORT', 'PGDATABASE'].every((key) => source.vars[key] === target.vars[key]);
  if (same) throw new MigrationError('SOURCE_DATABASE_URL and TARGET_DATABASE_URL are the same database.');
}

const psqlPath = () =>
  process.env.PG_BIN ? join(process.env.PG_BIN, process.platform === 'win32' ? 'psql.exe' : 'psql') : 'psql';

/** Starts psql on a connection. Errors show only their SQLSTATE, because messages can quote data. */
export function psql(connection) {
  const env = { ...process.env, ...connection.vars, PGCONNECT_TIMEOUT: '15', PGCLIENTENCODING: 'UTF8' };
  delete env.SOURCE_DATABASE_URL;
  delete env.TARGET_DATABASE_URL;
  const child = spawn(psqlPath(), ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (data) => (errors += data));
  child.stdin.on('error', () => undefined); // psql stopped early; its exit code says why.
  const done = new Promise((resolve, reject) => {
    child.on('error', () => reject(new MigrationError('psql was not found. Install the PostgreSQL client tools, or set PG_BIN.')));
    child.on('close', (code) => {
      if (code === 0) return resolve();
      const state = /(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b/.exec(errors)?.[1];
      reject(
        new MigrationError(
          state
            ? `${connection.name}: the database refused a statement (SQLSTATE ${state}).`
            : `${connection.name}: could not connect or finish. Check the address, password, network and sslmode.`,
        ),
      );
    });
  });
  return { child, done };
}

/** Runs one read-only query and returns its rows as objects. */
export async function query(connection, sql) {
  const { child, done } = psql(connection);
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (data) => (out += data));
  child.stdin.end(
    `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
     SET LOCAL row_security = off;
     SET LOCAL TimeZone = 'UTC';
     SELECT COALESCE(json_agg(q), '[]') FROM (${sql}) q;
     COMMIT;\n`,
  );
  await done;
  return JSON.parse(out);
}

export const ident = (name) => `"${name.replaceAll('"', '""')}"`;
export const literal = (text) => `'${text.replaceAll("'", "''")}'`;

/** Every public table Liquibase manages, with its columns in name order (generated ones left out). */
export const publicTables = (connection) =>
  query(
    connection,
    `SELECT c.relname AS name, json_agg(a.attname ORDER BY a.attname) AS columns
     FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
       AND c.relname NOT IN ('databasechangelog', 'databasechangeloglock')
     GROUP BY c.relname ORDER BY c.relname`,
  );

/** The parts of the sign-in tables that move. Sessions and tokens don't: people sign in again. */
export const AUTH_TABLES = [
  {
    name: 'users',
    columns: ['banned_until', 'created_at', 'email', 'email_confirmed_at', 'id', 'phone', 'phone_confirmed_at', 'raw_user_meta_data', 'updated_at'],
  },
  { name: 'identities', columns: ['id', 'identity_data', 'provider', 'provider_id', 'user_id'] },
];

/** Tables the changelogs fill themselves, so a new target isn't empty there. */
export const SEEDED_TABLES = ['popular_places'];

/** The applied changesets in order, which must be the same on both sides. */
export const changesets = (connection) =>
  query(connection, 'SELECT id, md5sum FROM public.databasechangelog ORDER BY orderexecuted, id');

/** Stops unless both databases have exactly the same changesets. */
export async function assertSameSchema(source, target) {
  const key = (rows) => rows.map((row) => `${row.id}:${row.md5sum}`);
  const from = key(await changesets(source));
  const to = key(await changesets(target));
  if (from.length === 0) throw new MigrationError('The source has no Liquibase changesets.');
  if (from.length !== to.length || from.some((value) => !to.includes(value))) {
    throw new MigrationError(
      `The databases have different changesets (source ${from.length}, target ${to.length}). Run the same Liquibase version of the changelogs on the target first.`,
    );
  }
  return from.length;
}

/** Runs a script's main function when it is started from the terminal. */
export function runAsScript(metaUrl, main) {
  if (!process.argv[1] || fileURLToPath(metaUrl) !== resolve(process.argv[1])) return;
  main().then(
    (ok) => {
      process.exitCode = ok === false ? 1 : 0;
    },
    (error) => {
      // Unexpected errors could quote data, so only their type is shown.
      console.error(`Stopped: ${error instanceof MigrationError ? error.message : `unexpected ${error?.name ?? 'error'}`}`);
      process.exitCode = 1;
    },
  );
}
