// Checks, before the Liquibase workflow touches a database, that the chosen target, the
// branch and the saved connection details belong together (VROAM-27). It only reads
// environment variables: it never connects to a database and never prints a secret.
import { pathToFileURL } from 'node:url';

const TARGETS = ['preview', 'production'];

/** Returns the problems found, in plain words without any secret value. Empty means OK. */
export function findTargetProblems(env) {
  const problems = [];
  const target = env.TARGET ?? '';
  const environment = `supabase-${target}`;
  const ref = env.SUPABASE_PROJECT_REF ?? '';
  const url = env.SUPABASE_DB_URL ?? '';
  const username = env.SUPABASE_DB_USERNAME ?? '';

  if (!TARGETS.includes(target)) return ['Choose preview or production as the target.'];
  if (target === 'production' && env.GIT_REF !== 'refs/heads/main') {
    problems.push('Production can be changed only from the main branch.');
  }

  const missing = [
    'SUPABASE_PROJECT_REF',
    'SUPABASE_DB_URL',
    'SUPABASE_DB_USERNAME',
    'SUPABASE_DB_PASSWORD',
  ].filter((name) => !env[name]);
  if (missing.length > 0) {
    problems.push(`Missing in the GitHub environment ${environment}: ${missing.join(', ')}.`);
    return problems;
  }

  for (const name of ['SUPABASE_PROJECT_REF', 'SUPABASE_DB_URL', 'SUPABASE_DB_USERNAME', 'SUPABASE_DB_PASSWORD']) {
    if (env[name] !== env[name].trim()) {
      problems.push(`${name} starts or ends with a space or a new line. Save it again without it.`);
    }
  }
  if (!/^[a-z0-9]+$/.test(ref)) {
    problems.push('SUPABASE_PROJECT_REF must be only the project ID (lowercase letters and numbers).');
  }
  const parts = /^jdbc:postgresql:\/\/([a-z0-9.-]+):(\d+)\/postgres\?(.+)$/.exec(url);
  if (!parts) {
    problems.push('SUPABASE_DB_URL must look like jdbc:postgresql://<host>:5432/postgres?sslmode=require, without a username or password.');
  }
  if (problems.length > 0) return problems;

  const [, host, port, query] = parts;
  const params = new URLSearchParams(query);
  if (port !== '5432') {
    problems.push('SUPABASE_DB_URL must use port 5432 (Session pooler), not the Transaction pooler.');
  }
  if (!['require', 'verify-ca', 'verify-full'].includes(params.get('sslmode') ?? '')) {
    problems.push('SUPABASE_DB_URL must include sslmode=require.');
  }
  if (params.has('user') || params.has('password')) {
    problems.push('SUPABASE_DB_URL must not contain a username or password.');
  }

  // Pooler: the project is in the username (postgres.<ref>). Direct: it is in the host.
  const viaPooler = host.endsWith('.pooler.supabase.com');
  const belongs = viaPooler
    ? /^[a-z0-9_]+$/.test(username.split('.')[0]) && username.split('.').slice(1).join('.') === ref
    : host === `db.${ref}.supabase.co`;
  if (!belongs) {
    problems.push(`The database details in ${environment} do not belong to the project in SUPABASE_PROJECT_REF. With the Session pooler, the username must be postgres.<project ref>.`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = findTargetProblems(process.env);
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(`Target check passed: ${process.env.TARGET}.`);
}
