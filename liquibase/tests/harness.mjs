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

/**
 * What the changelogs expect from Supabase, as a standard PostgreSQL gets it: the same file
 * the GitHub check and a future move use (VROAM-26).
 */
export const STANDARD_POSTGRES = readFileSync(join(liquibaseDir, 'compat', 'standard-postgres.sql'), 'utf8');

/**
 * Supabase's default grants to the API roles on new public tables and functions. Tests add
 * them on purpose: the changelogs must revoke what they don't want, because a Supabase
 * project may have them on.
 */
export const SUPABASE_DEFAULT_GRANTS = `
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated;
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

/** With VROAM_TEST_DEFAULT_GRANTS=off, as on a project created without Supabase's default grants. */
export async function createDatabase({
  defaultGrants = process.env.VROAM_TEST_DEFAULT_GRANTS !== 'off',
} = {}) {
  const db = await PGlite.create();
  await db.exec(STANDARD_POSTGRES);
  if (defaultGrants) await db.exec(SUPABASE_DEFAULT_GRANTS);
  return db;
}

/** The changeset that makes new rides and seat requests need a phone number and UPI ID. */
export const CONTACT_DETAILS_CHANGESET = 'vroam:078-rides-need-contact-details';

/**
 * Test-only (VROAM-25): since changeset 078, a ride or seat request needs the creator's or
 * requester's phone number and UPI ID, as every real account has after setup. Most tests
 * create people directly and test something else, so after 078 is applied this fixture gives
 * a person made-up details (a +9190… number and a test@okaxis-style UPI ID, never real ones)
 * just before their first ride or request, keeping any details the test set itself. It runs
 * before the real check (trigger names sort first) and changes nothing else. Tests of the
 * requirement itself switch it off with withoutContactFixture. It lives in its own schema,
 * outside the app's `public` schema that the privilege tests inspect.
 */
const CONTACT_FIXTURE = `
  CREATE SCHEMA IF NOT EXISTS test_support;
  CREATE OR REPLACE FUNCTION test_support.fill_contact_details() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fixture$
  DECLARE
    v_user_id uuid;
    v_digits text;
  BEGIN
    IF TG_TABLE_NAME = 'rides' THEN v_user_id := NEW.creator_id; ELSE v_user_id := NEW.user_id; END IF;
    v_digits := lpad((('x' || substr(md5(v_user_id::text), 1, 8))::bit(32)::bigint % 100000000)::text, 8, '0');
    INSERT INTO public.user_private_details (user_id, phone, upi_id)
    VALUES (v_user_id, '+9190' || v_digits, 'test.' || substr(md5(v_user_id::text), 1, 10) || '@okaxis')
    ON CONFLICT (user_id) DO UPDATE
      SET phone = COALESCE(public.user_private_details.phone, EXCLUDED.phone),
          upi_id = COALESCE(public.user_private_details.upi_id, EXCLUDED.upi_id)
      WHERE public.user_private_details.phone IS NULL OR public.user_private_details.upi_id IS NULL;
    RETURN NEW;
  END;
  $fixture$;
  DROP TRIGGER IF EXISTS rides_0_test_contact_details ON public.rides;
  DROP TRIGGER IF EXISTS ride_requests_0_test_contact_details ON public.ride_requests;
  CREATE TRIGGER rides_0_test_contact_details BEFORE INSERT ON public.rides
    FOR EACH ROW EXECUTE FUNCTION test_support.fill_contact_details();
  CREATE TRIGGER ride_requests_0_test_contact_details BEFORE INSERT ON public.ride_requests
    FOR EACH ROW EXECUTE FUNCTION test_support.fill_contact_details();
`;

/** Applies each changeset in its own transaction, as Liquibase does. */
export async function applyChangesets(db, changesets) {
  for (const cs of changesets) {
    try {
      await db.transaction((tx) => tx.exec(cs.sql));
    } catch (error) {
      throw new Error(`Applying ${cs.id} failed: ${error.message}`, { cause: error });
    }
    if (cs.id === CONTACT_DETAILS_CHANGESET) await db.exec(CONTACT_FIXTURE);
  }
}

/** Switches the contact-details fixture off, so tests see the real requirement (changeset 078). */
export async function withoutContactFixture(db) {
  await db.exec(`
    ALTER TABLE public.rides DISABLE TRIGGER rides_0_test_contact_details;
    ALTER TABLE public.ride_requests DISABLE TRIGGER ride_requests_0_test_contact_details;
  `);
}

/**
 * Makes an account like one set up before VROAM-25, with no phone number and/or UPI ID. The
 * "can't remove" check (changeset 077) is switched off for this one statement only.
 */
export async function clearContactDetails(db, userId, { phone = false, upi = false } = {}) {
  await db.transaction(async (tx) => {
    await tx.exec('ALTER TABLE public.user_private_details DISABLE TRIGGER user_private_details_require_contact');
    await tx.query(
      `UPDATE public.user_private_details
       SET phone = CASE WHEN $2 THEN NULL ELSE phone END, upi_id = CASE WHEN $3 THEN NULL ELSE upi_id END
       WHERE user_id = $1`,
      [userId, phone, upi],
    );
    await tx.exec('ALTER TABLE public.user_private_details ENABLE TRIGGER user_private_details_require_contact');
  });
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
