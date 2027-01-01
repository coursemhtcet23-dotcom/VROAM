// VROAM-26: a rehearsal of a move from Supabase to a standard PostgreSQL, with made-up data
// between two disposable databases (docs/AWS_MIGRATION.md). It runs the real scripts in
// liquibase/migrate. Run with `npm run test:db:pg`; needs local PostgreSQL binaries like
// concurrency.pgtest.mjs, and skips without them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadChangesets, STANDARD_POSTGRES, SUPABASE_DEFAULT_GRANTS, TEST_PIN_VALUES } from './harness.mjs';
import { assertSafeTarget, connectionFrom, MigrationError } from '../migrate/common.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);
const binDir = [process.env.PG_BIN, ...(process.env.PATH ?? '').split(delimiter)]
  .filter(Boolean)
  .find((dir) => ['initdb', 'pg_ctl', 'psql'].every((b) => existsSync(join(dir, exe(b)))));
const bin = (name) => join(binDir, exe(name));
const changesets = loadChangesets();

let dataDir;
let port;

function sql(db, text) {
  const result = spawnSync(
    bin('psql'),
    ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', db, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'],
    { input: text, encoding: 'utf8', timeout: 120_000 },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
const address = (db) => `postgresql://postgres:made-up-password@127.0.0.1:${port}/${db}`;

/** Runs one of the scripts as the operator would; returns its exit code and everything it printed. */
function script(name, source, target) {
  const result = spawnSync(process.execPath, [join(here, '..', 'migrate', `${name}.mjs`)], {
    env: {
      ...process.env,
      PG_BIN: binDir,
      SOURCE_DATABASE_URL: address(source),
      ...(target ? { TARGET_DATABASE_URL: address(target) } : {}),
    },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** A database built as Liquibase does, including its own table of applied changesets. */
function build(db, { supabase = false, upTo = changesets.length } = {}) {
  sql('postgres', `CREATE DATABASE ${db}`);
  const applied = changesets.slice(0, upTo);
  const md5 = (text) => createHash('md5').update(text).digest('hex');
  sql(
    db,
    [
      STANDARD_POSTGRES,
      supabase ? SUPABASE_DEFAULT_GRANTS : '',
      'CREATE TABLE public.databasechangelog (id text, md5sum text, orderexecuted int);',
      ...applied.map((cs) => `BEGIN;\n${cs.sql}\nCOMMIT;`),
      ...applied.map((cs, i) => `INSERT INTO public.databasechangelog VALUES ('${cs.id}', '${md5(cs.sql)}', ${i});`),
    ].join('\n'),
  );
}

const ids = {
  cara: '00000000-0000-4000-8000-0000000000c1',
  alice: '00000000-0000-4000-8000-0000000000c2',
  community: '50000000-0000-4000-8000-00000000000a',
};
const as = (userId, body) => `
BEGIN;
SET LOCAL "request.jwt.claims" = '{"sub":"${userId}","role":"authenticated"}';
SET LOCAL ROLE authenticated;
${body}
COMMIT;`;

/** A ride from posting to a confirmed payment, with a chat, through the app's own functions. */
function addData(db) {
  const person = (id, name, n) => `
    INSERT INTO auth.users (id, email, created_at, raw_user_meta_data)
      VALUES ('${id}', 'person${n}@example.invalid', now(), '{"name": "Person ${n}"}');
    INSERT INTO auth.identities (user_id, provider, provider_id, identity_data)
      VALUES ('${id}', 'google', 'made-up-google-id-${n}', '{"sub": "made-up-google-id-${n}"}');
    INSERT INTO auth.sessions (id, user_id) VALUES (gen_random_uuid(), '${id}');
    INSERT INTO public.profiles (id, display_name) VALUES ('${id}', ${name});
    INSERT INTO public.user_private_details (user_id, phone, upi_id) VALUES ('${id}', '+91900000000${n}', 'person${n}@okaxis');`;
  sql(
    db,
    `${person(ids.cara, `'Cara शाह'`, 1)} ${person(ids.alice, `E'Alice\\tO''Brien \\\\ N'`, 2)}
     INSERT INTO public.communities (id, name, type, access_type, status, created_by)
       VALUES ('${ids.community}', 'NMIMS (test)', 'college', 'open', 'active', '${ids.cara}');
     ${as(ids.cara, `SELECT public.join_community('${ids.community}');`)}
     ${as(ids.alice, `SELECT public.join_community('${ids.community}');`)}`,
  );
  const value = (text) => sql(db, text).split('\n').pop();
  sql(db, as(ids.cara, `SELECT * FROM public.create_ride_with_locations('${randomUUID()}', 'Borivali', 'NMIMS',
      now() + interval '3 hours', 4, 'cab', 'equal', E'Gate 1\\nnear the tree', NULL, ARRAY['${ids.community}']::uuid[], ${TEST_PIN_VALUES});`));
  const ride = value('SELECT id FROM public.rides');
  sql(db, as(ids.alice, `SELECT * FROM public.request_to_join_with_locations('${randomUUID()}', '${ride}', 'Kandivali', 'NMIMS', ${TEST_PIN_VALUES});`));
  sql(db, as(ids.cara, `SELECT public.respond_to_join_request((SELECT id FROM public.ride_requests), true);`));
  const terms = value('SELECT public.ride_chat_terms_version()');
  sql(db, as(ids.alice, `SELECT public.accept_ride_chat_terms('${terms}');
      SELECT * FROM public.send_ride_message('${ride}', '${randomUUID()}', E'On my way 🚕\\n\\\\. see you');`));
  sql(db, as(ids.cara, `SELECT public.start_ride('${ride}'); SELECT * FROM public.finalize_ride_fare('${ride}', 53611);`));
  sql(db, as(ids.alice, `SELECT public.report_payment('${ride}', 'cash');`));
  const payment = value('SELECT id FROM public.payments');
  sql(db, as(ids.cara, `SELECT public.confirm_payment('${payment}'); SELECT public.complete_ride('${ride}');`));
  return ride;
}

describe('connection checks', () => {
  const at = (text) => connectionFrom('X', { X: text });
  it('needs a full address, and TLS for anything that is not this computer', () => {
    for (const bad of [undefined, 'x', 'mysql://u:p@h/d', 'postgresql://h/d', 'postgresql://u:p@h', 'postgresql://u:p@h/d?sslmode=disable']) {
      assert.throws(() => at(bad), MigrationError);
    }
    assert.equal(at('postgresql://u:p%40ss@db.example.invalid/d').vars.PGPASSWORD, 'p@ss');
    assert.equal(at('postgresql://u:p@db.example.invalid/d').vars.PGSSLMODE, 'require');
  });
  it('never writes to a Supabase project or to the source itself', () => {
    const source = at('postgresql://u:p@db.abc.supabase.co/postgres');
    for (const target of ['postgresql://u:p@db.xyz.supabase.co/postgres', 'postgresql://u:p@aws-1-ap-south-1.pooler.supabase.com/postgres']) {
      assert.throws(() => assertSafeTarget(source, at(target)), /Supabase/);
    }
    const other = at('postgresql://u:p@db.example.invalid/vroam');
    assert.throws(() => assertSafeTarget(other, other), /same database/);
  });
});

describe('moving to a standard PostgreSQL', { skip: binDir ? false : 'PostgreSQL binaries not found (set PG_BIN)' }, () => {
  let ride;
  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'vroam-move-'));
    port = await new Promise((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const free = server.address().port;
        server.close(() => resolve(free));
      });
    });
    const init = spawnSync(bin('initdb'), ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-locale'], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const start = spawnSync(
      bin('pg_ctl'),
      ['-D', dataDir, '-l', join(dataDir, 'server.log'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1`, 'start'],
      { stdio: 'ignore', timeout: 120_000 },
    );
    assert.equal(start.status, 0, 'pg_ctl start failed');
    build('source', { supabase: true });
    ride = addData('source');
    build('target');
  });
  after(() => {
    if (!dataDir) return;
    spawnSync(bin('pg_ctl'), ['-D', dataDir, '-m', 'immediate', '-w', 'stop']);
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('checks that both sides are ready', () => {
    const { code, output } = script('check', 'source', 'target');
    assert.equal(code, 0, output);
    assert.match(output, /Ready/);
  });

  it('finds differences before the copy, copies everything, then verifies it', () => {
    assert.equal(script('verify', 'source', 'target').code, 1);
    const copied = script('copy', 'source', 'target');
    assert.equal(copied.code, 0, copied.output);
    const verified = script('verify', 'source', 'target');
    assert.equal(verified.code, 0, verified.output);
    assert.match(verified.output, /fares \(INR\): 536\.11/);
    assert.match(verified.output, /payments confirmed \(INR\): 268\.05/);
    for (const { output } of [copied, verified]) {
      assert.doesNotMatch(output, /Cara|Alice|example\.invalid|okaxis|\+9190|On my way|made-up/, 'no personal data or password');
    }
  });

  it('keeps every person’s user id, rides, payments and chat, found again by Google id', () => {
    const userId = sql('target', `SELECT user_id FROM auth.identities WHERE provider = 'google' AND provider_id = 'made-up-google-id-2'`);
    assert.equal(userId, ids.alice);
    const seen = (db) =>
      sql(db, as(userId, `SELECT json_agg(r) FROM public.list_my_rides('past') r;
        SELECT json_agg(p) FROM public.list_my_payment_history() p;
        SELECT json_agg(m) FROM public.list_ride_messages('${ride}') m;`));
    assert.match(seen('target'), /On my way/);
    assert.equal(seen('target'), seen('source'));
    assert.equal(sql('target', 'SELECT count(*) FROM auth.sessions'), '0', 'people sign in again');
  });

  it('works for new rides afterwards, with numbering carried on', () => {
    sql('target', as(ids.alice, `SELECT public.leave_community('${ids.community}'); SELECT public.join_community('${ids.community}');`));
    assert.equal(
      sql('target', `SELECT count(*) = count(DISTINCT id) AND max(id) = count(*) FROM public.community_membership_events`),
      't',
    );
  });

  it('refuses to copy into a database that already has data', () => {
    const { code, output } = script('copy', 'source', 'target');
    assert.equal(code, 1);
    assert.match(output, /already has data/);
  });

  it('detects a missing row, a changed value, a broken link and a changed access rule', () => {
    const spoil = (change, expected) => {
      sql('postgres', 'DROP DATABASE IF EXISTS spoiled');
      build('spoiled');
      assert.equal(script('copy', 'source', 'spoiled').code, 0);
      sql('spoiled', `SET session_replication_role = replica; ${change}`);
      const { code, output } = script('verify', 'source', 'spoiled');
      assert.equal(code, 1, `not detected: ${change}`);
      assert.match(output, expected);
      assert.match(output, /STOP/);
    };
    spoil('DELETE FROM public.notifications WHERE id = (SELECT id FROM public.notifications LIMIT 1)', /public\.notifications: \d+ rows on the source/);
    spoil(`UPDATE public.fare_shares SET amount = amount + 0.01 WHERE id = (SELECT id FROM public.fare_shares LIMIT 1)`, /total fare shares \(INR\): different/);
    spoil(`UPDATE public.profiles SET display_name = 'X' WHERE id = '${ids.alice}'`, /table public\.profiles: different/);
    spoil(`DELETE FROM public.profiles WHERE id = '${ids.alice}'`, /link ride_members: .* point at nothing|link public\.ride_members: .* point at nothing/);
    spoil('GRANT SELECT ON public.payments TO authenticated', /SELECT right of authenticated public\.payments|access rule SELECT right of authenticated payments/);
    spoil('ALTER TABLE public.rides DISABLE ROW LEVEL SECURITY', /row-level security rides: different/);
  });

  it('refuses a target built from other changesets, and leaves nothing behind when a copy fails', () => {
    build('older', { upTo: changesets.length - 1 });
    const older = script('copy', 'source', 'older');
    assert.equal(older.code, 1);
    assert.match(older.output, /different changesets/);

    build('broken');
    sql('broken', 'ALTER TABLE public.user_private_details DROP COLUMN phone CASCADE');
    const broken = script('copy', 'source', 'broken');
    assert.equal(broken.code, 1);
    assert.match(broken.output, /SQLSTATE 42703/);
    assert.equal(sql('broken', 'SELECT (SELECT count(*) FROM auth.users) + (SELECT count(*) FROM public.communities)'), '0');
  });

  it('names what would not move', () => {
    sql('source', `INSERT INTO auth.users (id) VALUES ('00000000-0000-4000-8000-0000000000c9');
      INSERT INTO public.profiles (id, display_name) VALUES ('00000000-0000-4000-8000-0000000000c9', 'No Google');
      CREATE FUNCTION public.uses_vault() RETURNS text LANGUAGE plpgsql AS 'BEGIN RETURN (SELECT max(name) FROM vault.secrets); END';`);
    const { code, output } = script('check', 'source');
    assert.equal(code, 1);
    assert.match(output, /uses_vault/);
    assert.match(output, /1 profile\(s\) have no Google identity/);
  });
});
