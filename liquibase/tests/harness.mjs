// Disposable PostgreSQL for changelog tests, without Docker: PGlite runs PostgreSQL compiled
// to WebAssembly inside Node, in memory, and is discarded when the test process exits.
//
// It applies the formatted-SQL changesets listed in db.changelog-master.yaml in order and can
// run their `--rollback` statements in reverse, the same apply/rollback round trip the
// GitHub Liquibase check performs with the real Liquibase CLI.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PGlite } from '@electric-sql/pglite';

const liquibaseDir = join(dirname(fileURLToPath(import.meta.url)), '..');

// Same Supabase objects as the "Create Supabase Auth and Realtime stub" step in .github/workflows/liquibase.yml.
export const SUPABASE_STUB = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;
-- Supabase Realtime (VROAM-21): realtime.messages with RLS, topic() and send(), enough for
-- the ride chat channel policy and the broadcasts sent by the database.
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  extension text NOT NULL,
  payload jsonb,
  event text,
  private boolean NOT NULL DEFAULT false,
  inserted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('realtime.topic', true), '')
$$;
CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean DEFAULT true)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO realtime.messages (topic, extension, payload, event, private)
  VALUES ($3, 'broadcast', $1, $2, $4)
$$;
GRANT USAGE ON SCHEMA realtime TO anon, authenticated;
GRANT SELECT ON realtime.messages TO authenticated;
`;

/**
 * The Supabase Auth sign-in tables and columns that account deletion (changelog 014) clears,
 * modelled on Supabase's own definitions (refresh_tokens.user_id is varchar there). Only the
 * account deletion tests add them; the changelogs themselves need just SUPABASE_STUB.
 */
export const SUPABASE_AUTH_SIGN_IN_TABLES = `
ALTER TABLE auth.users
  ADD COLUMN email varchar(255),
  ADD COLUMN phone text,
  ADD COLUMN email_confirmed_at timestamptz,
  ADD COLUMN phone_confirmed_at timestamptz,
  ADD COLUMN raw_user_meta_data jsonb,
  ADD COLUMN banned_until timestamptz,
  ADD COLUMN updated_at timestamptz;
CREATE TABLE auth.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE auth.refresh_tokens (
  id bigserial PRIMARY KEY,
  token varchar(255),
  user_id varchar(255),
  session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE
);
CREATE TABLE auth.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  identity_data jsonb NOT NULL
);
`;

/**
 * Pins for rides and seat requests made by tests that are not about locations. Since
 * changelog 020 every new ride and request needs both places pinned. The same public points
 * as the map tests (changelog 016).
 */
export const TEST_START = [19.2289, 72.857208];
export const TEST_END = [19.022978, 72.856978];
/** [start lat, start lng, end lat, end lng], in the order the *_with_locations functions take them. */
export const TEST_PINS = [...TEST_START, ...TEST_END];
/** SQL literals for direct inserts: origin_lat, origin_lng, destination_lat, destination_lng. */
export const TEST_PIN_COLUMNS = 'origin_lat, origin_lng, destination_lat, destination_lng';
export const TEST_PIN_VALUES = TEST_PINS.join(', ');

/** Changesets in master-changelog order: { id, file, sql, rollback }. */
export function loadChangesets() {
  const master = readFileSync(join(liquibaseDir, 'db.changelog-master.yaml'), 'utf8');
  const files = [...master.matchAll(/^\s*file:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  const changesets = [];
  for (const file of files) {
    const text = readFileSync(join(liquibaseDir, file), 'utf8');
    let current = null;
    for (const line of text.split(/\r?\n/)) {
      const header = line.match(/^--changeset\s+(\S+)/);
      if (header) {
        current = { id: header[1], file, sql: [], rollback: [] };
        changesets.push(current);
      } else if (current && line.startsWith('--rollback ')) {
        current.rollback.push(line.slice('--rollback '.length));
      } else if (current) {
        current.sql.push(line);
      }
    }
  }
  return changesets.map((cs) => ({ ...cs, sql: cs.sql.join('\n'), rollback: cs.rollback.join('\n') }));
}

export async function createDatabase() {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUB);
  return db;
}

/** Applies each changeset in its own transaction, as Liquibase does. */
export async function applyChangesets(db, changesets) {
  for (const cs of changesets) {
    try {
      await db.transaction((tx) => tx.exec(cs.sql));
    } catch (error) {
      throw new Error(`Applying ${cs.id} failed: ${error.message}`, { cause: error });
    }
  }
}

/** Rolls back the given changesets newest-first, as `liquibase rollback-count` does. */
export async function rollbackChangesets(db, changesets) {
  for (const cs of [...changesets].reverse()) {
    if (!cs.rollback.trim()) throw new Error(`${cs.id} has no explicit rollback`);
    try {
      await db.transaction((tx) => tx.exec(cs.rollback));
    } catch (error) {
      throw new Error(`Rolling back ${cs.id} failed: ${error.message}`, { cause: error });
    }
  }
}

/**
 * Runs `fn` in a transaction as a Supabase API caller: `authenticated` with the given user
 * id as the JWT subject, or `anon` when userId is null. Commits on success.
 */
export function asCaller(db, userId, fn) {
  return db.transaction(async (tx) => {
    const claims = userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' };
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.exec(`SET LOCAL ROLE ${userId ? 'authenticated' : 'anon'}`);
    return fn(tx);
  });
}

/**
 * Like asCaller, but saves rows as they could be saved before changelog 020: the
 * "both places pinned" insert checks are switched off for this transaction only (ALTER TABLE
 * is transactional), so tests can make text-only rides and requests like the ones already in
 * the database. Every other trigger and rule still runs.
 */
export function asCallerBeforePins(db, userId, fn) {
  return db.transaction(async (tx) => {
    await tx.exec(`
      ALTER TABLE public.rides DISABLE TRIGGER rides_require_place_pins;
      ALTER TABLE public.ride_requests DISABLE TRIGGER ride_requests_require_place_pins;
    `);
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: 'authenticated' }),
    ]);
    await tx.exec('SET LOCAL ROLE authenticated');
    const result = await fn(tx);
    // Run the deferred checks (such as the ride audience) now, so the table can be altered back.
    await tx.exec(`
      SET CONSTRAINTS ALL IMMEDIATE;
      RESET ROLE;
      ALTER TABLE public.rides ENABLE TRIGGER rides_require_place_pins;
      ALTER TABLE public.ride_requests ENABLE TRIGGER ride_requests_require_place_pins;
    `);
    return result;
  });
}

/** Resolves to the SQLSTATE a promise rejects with, or fails if it resolves. */
export async function sqlStateOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  throw new Error('Expected the statement to fail, but it succeeded');
}
