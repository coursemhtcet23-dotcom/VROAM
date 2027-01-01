// The Liquibase workflow's target check (VROAM-27). All values are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findTargetProblems } from '../ci/check-target.mjs';

const REF = 'abcdefghijklmnopqrst';
const OTHER = 'zyxwvutsrqponmlkjihg';
const POOLER = 'jdbc:postgresql://aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require';
const good = {
  TARGET: 'production',
  GIT_REF: 'refs/heads/main',
  SUPABASE_PROJECT_REF: REF,
  SUPABASE_DB_URL: POOLER,
  SUPABASE_DB_USERNAME: `postgres.${REF}`,
  SUPABASE_DB_PASSWORD: 'made-up-password',
};
const problems = (changes) => findTargetProblems({ ...good, ...changes });

test('accepts matching details for both targets, by pooler or direct connection', () => {
  assert.deepEqual(problems({}), []);
  assert.deepEqual(problems({ TARGET: 'preview', GIT_REF: 'refs/heads/feature/VROAM-1' }), []);
  assert.deepEqual(
    problems({
      SUPABASE_DB_URL: `jdbc:postgresql://db.${REF}.supabase.co:5432/postgres?sslmode=require`,
      SUPABASE_DB_USERNAME: 'postgres',
    }),
    [],
  );
});

test('refuses an unknown target, and production from any branch or tag but main', () => {
  assert.match(problems({ TARGET: '' })[0], /preview or production/);
  assert.match(problems({ TARGET: 'staging' })[0], /preview or production/);
  for (const ref of ['refs/heads/feature/VROAM-1', 'refs/tags/main', '']) {
    assert.match(problems({ GIT_REF: ref })[0], /only from the main branch/);
  }
});

test('refuses details of another project', () => {
  for (const changes of [
    { SUPABASE_DB_USERNAME: `postgres.${OTHER}` },
    { SUPABASE_PROJECT_REF: OTHER },
    { SUPABASE_DB_USERNAME: 'postgres' },
    { SUPABASE_DB_USERNAME: `postgres.${REF}.${OTHER}` },
    { SUPABASE_DB_URL: `jdbc:postgresql://db.${OTHER}.supabase.co:5432/postgres?sslmode=require` },
    { SUPABASE_DB_URL: 'jdbc:postgresql://example.com:5432/postgres?sslmode=require' },
  ]) {
    assert.match(problems(changes).join(), /do not belong/);
  }
});

test('names missing values and explains badly saved ones', () => {
  assert.match(
    problems({ SUPABASE_PROJECT_REF: '', SUPABASE_DB_PASSWORD: undefined })[0],
    /supabase-production: SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD/,
  );
  assert.match(problems({ SUPABASE_DB_USERNAME: `postgres.${REF}\n` })[0], /space or a new line/);
  assert.match(problems({ SUPABASE_DB_URL: `postgresql://postgres.${REF}:pw@host:5432/postgres` })[0], /must look like/);
  assert.match(problems({ SUPABASE_DB_URL: POOLER.replace('5432', '6543') })[0], /port 5432/);
  assert.match(problems({ SUPABASE_DB_URL: POOLER.replace('require', 'disable') })[0], /sslmode=require/);
  assert.match(problems({ SUPABASE_DB_URL: `${POOLER}&password=x` })[0], /must not contain/);
});

test('never repeats a secret in a message', () => {
  const secret = 'do-not-print-me';
  const text = problems({
    SUPABASE_DB_URL: `postgresql://${secret}`,
    SUPABASE_DB_USERNAME: ` ${secret}`,
    SUPABASE_DB_PASSWORD: ` ${secret}`,
  }).join(' ');
  assert.ok(text.length > 0);
  assert.ok(!text.includes(secret));
});
