#!/usr/bin/env node
/**
 * Run the backend integration suites (apps/server/src/*.e2e.ts), in parallel and isolated.
 *
 *   node scripts/ci-e2e-shard.mjs                     every suite
 *   node scripts/ci-e2e-shard.mjs <shard> <total>     run shard 1..total
 *   node scripts/ci-e2e-shard.mjs --only auth,rbac    just these suites
 *   options: --jobs <n> (default: half the cores, at most 6), --list (only print the suites)
 *
 * Each suite gets its own real PostgreSQL database (a copy of a migrated template on a
 * throwaway server, scripts/lib/test-postgres.mjs) and its own ports, so suites cannot see
 * each other's rows. SWC only transpiles here: `npm run build` typechecks these files.
 *
 * Suites are discovered from apps/server/src, so a new one is picked up without
 * editing CI; a suite file with no `e2e:*` script in package.json is an error.
 * E2E_EXCLUDE (comma-separated script names) leaves suites out of every shard.
 * A failing suite does not stop the run: all run, then the exit code is 1. Full logs are
 * in test-results/integration.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { createTemplate, startTestPostgres } from './lib/test-postgres.mjs';

const SUITE_TIMEOUT_MS = Number(process.env.E2E_SUITE_TIMEOUT_MS ?? 15 * 60_000);
// Slow suites (they build the web app or render documents): dealt out first so
// they spread across shards instead of piling up in one.
const HEAVY = ['cookie', 'documents', 'frontend-sso', 'frontend-teams', 'legal', 'pages', 'recette', 'seo', 'website'];

// Settings a suite needs and does not set itself (a developer's .env used to hide it).
const SUITE_ENV = {
  // Puts its tenants on a tier with PUT /subscription, which is off by default.
  'e2e:marketing': { SELF_SERVICE_TIER_CHANGE: 'true' },
  'e2e:entitlements': { SELF_SERVICE_TIER_CHANGE: 'true' },
  // Asserts links to the tenant's own host, which are only built when subdomains are live.
  'e2e:password-reset': { TENANT_SUBDOMAINS: 'true' },
  // Create their schools through the free POST /auth/register, which is off by default
  // (cloud schools come from the paid registration, suite e2e:paid-registration).
  ...Object.fromEntries(
    [
      'e2e:auth', 'e2e:auth:mfa-scope', 'e2e:self-service', 'e2e:admin-activation', 'e2e:verification',
      'e2e:security', 'e2e:security-advanced', 'e2e:frontend-teams', 'e2e:registration', 'e2e:sso',
      'e2e:teams-provisioning',
    ].map((name) => [name, { FREE_REGISTRATION: 'true' }]),
  ),
};
// Suites asserting that a mail was really handed to a server, not only logged.
const NEEDS_SMTP = ['e2e:admin-activation'];

const argv = process.argv.slice(2);
const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] ?? '' : null);
const [shard, total] = /^\d+$/.test(argv[0] ?? '') ? argv.slice(0, 2).map(Number) : [1, 1];
const jobs = Number(option('--jobs') ?? process.env.E2E_JOBS ?? Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2))));
const only = option('--only')?.split(',').map((s) => s.trim().replace(/^e2e:/, '')).filter(Boolean) ?? null;
if (![shard, total, jobs].every(Number.isInteger) || shard < 1 || shard > total || jobs < 1) {
  console.error('usage: ci-e2e-shard.mjs [<shard 1..total> <total>] [--only a,b] [--jobs n] [--list]');
  process.exit(2);
}

const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
const excluded = (process.env.E2E_EXCLUDE ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const files = readdirSync('apps/server/src').filter((f) => f === 'e2e.ts' || f.endsWith('.e2e.ts'));
const suites = files.map((file) => {
  // Env-prefixed variants (e2e:nats) need services CI does not run.
  const name = Object.keys(scripts).find(
    (k) => /^e2e(:|$)/.test(k) && scripts[k].startsWith('ts-node ') && scripts[k].endsWith(`apps/server/src/${file}`),
  );
  if (!name) {
    console.error(`::error::apps/server/src/${file} has no e2e:* script in package.json`);
    process.exit(2);
  }
  return { name, file, size: statSync(`apps/server/src/${file}`).size, heavy: HEAVY.includes(file.replace(/\.e2e\.ts$/, '')) };
});

const unknown = (only ?? []).filter((o) => !suites.some((s) => s.name === `e2e:${o}`));
if (unknown.length) {
  console.error(`unknown suite(s): ${unknown.join(', ')}`);
  process.exit(2);
}
const kept = suites.filter((s) => !excluded.includes(s.name) && (!only || only.includes(s.name.slice(4))));
// Longest first (size is a fair guess), so no long suite is left to run alone at the end.
kept.sort((a, b) => Number(b.heavy) - Number(a.heavy) || b.size - a.size || a.name.localeCompare(b.name));
const mine = kept.filter((_, i) => i % total === shard - 1);

console.log(`Shard ${shard}/${total}: ${mine.length} of ${kept.length} suites, ${jobs} at a time`);
if (argv.includes('--list')) {
  console.log(mine.map((s) => s.name).join('\n'));
  process.exit(0);
}

/** A local SMTP server that accepts every message and discards it. */
function smtpSink() {
  const server = createServer((socket) => {
    let inData = false;
    let buffer = '';
    socket.on('error', () => {});
    socket.write('220 sink\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line !== '.') continue;
          inData = false;
          socket.write('250 ok\r\n');
        } else if (/^DATA$/i.test(line)) {
          inData = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT$/i.test(line)) {
          socket.end('221 bye\r\n');
        } else {
          socket.write('250 ok\r\n');
        }
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const LOGS = 'test-results/integration';

/**
 * What every suite gets, and nothing from a developer's `.env`: external services are blanked
 * (empty, not absent: the config loader re-reads `.env` for absent keys). Redis would be shared
 * between suites that use the same tenant names, and mail, Stripe and AI keys there are real.
 */
const DOTENV_KEYS = existsSync('.env')
  ? readFileSync('.env', 'utf8').split('\n').map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1]).filter(Boolean)
  : [];
const EXTERNAL = /REDIS|MINIO|NATS|STRIPE|BREVO|MAIL|SENTRY|TEAMS|SSO|ORIGIN|DOMAIN|PUBLIC_APP_URL|^RATE_LIMIT$/;
const BASE_ENV = {
  ...Object.fromEntries(DOTENV_KEYS.filter((k) => EXTERNAL.test(k)).map((k) => [k, ''])),
  EDUSCOLA_ENV_FILE: '/dev/null',
  AUTH_SECRET: 'ci-test-secret-not-for-production',
  EVENT_TRANSPORT: 'memory',
  ANTHROPIC_API_KEY: 'test-mock',
};

/** Own ports and browser profile: several suites share a default. Below the ephemeral range, eight per suite. */
function portsOf(suite) {
  const names = [...new Set(readFileSync(`apps/server/src/${suite.file}`, 'utf8').match(/\bE2E_\w*PORT\b/g) ?? [])];
  const base = 21000 + suites.indexOf(suite) * 8;
  const own = { PRERENDER_PORT: String(base + 7), PRERENDER_PROFILE_DIR: resolve(`apps/web/dist-e2e/chromium-profile-prerender-${suites.indexOf(suite)}`) };
  return { ...own, ...Object.fromEntries(names.map((n, i) => [n, String(base + i)])) };
}

async function run(suite) {
  const db = `e2e_${suites.indexOf(suite)}`;
  const DATABASE_URL = await pg.create(db, TEMPLATE);
  const env = {
    ...process.env, ...BASE_ENV, ...portsOf(suite), DATABASE_URL, MIGRATOR_DATABASE_URL: DATABASE_URL,
    E2E_PG_ADMIN_URL: pg.url('postgres'), ...SUITE_ENV[suite.name],
  };
  const smtp = NEEDS_SMTP.includes(suite.name) ? await smtpSink() : null;
  if (smtp) Object.assign(env, { MAIL_HOST: '127.0.0.1', MAIL_PORT: String(smtp.address().port) });
  try {
    return await spawnSuite(suite, env);
  } finally {
    smtp?.close();
    await pg.drop(db).catch(() => {});
  }
}

const running = new Set();
function spawnSuite({ name, file: script }, env) {
  return new Promise((resolve) => {
    const file = `${LOGS}/${name.replace(/:/g, '_')}.log`;
    const log = createWriteStream(file);
    // Own process group, so a timeout also stops what the suite spawned.
    const child = spawn(process.execPath, ['-r', './scripts/lib/register-ts.cjs', `apps/server/src/${script}`], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env });
    running.add(child);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid, 'SIGKILL');
    }, SUITE_TIMEOUT_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      running.delete(child);
      // Let the last output through, then stop helpers left behind (a renderer, a browser): they hold the pipes.
      setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* none left */ }
        log.end(() => resolve({ file, status: timedOut ? 'timeout' : code === 0 ? 'pass' : `exit ${code}` }));
      }, 100);
    });
  });
}

mkdirSync(LOGS, { recursive: true });
const startedAt = Date.now();
const TEMPLATE = 'e2e_template';
const pg = await startTestPostgres();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    for (const child of running) try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    await pg.stop();
    process.exit(130);
  });
}

const results = [];
try {
  await createTemplate(pg, TEMPLATE);
  const queue = [...mine];
  await Promise.all(Array.from({ length: Math.min(jobs, mine.length) }, async () => {
    for (let suite = queue.shift(); suite; suite = queue.shift()) {
      const started = Date.now();
      const { status, file } = await run(suite);
      const seconds = Math.round((Date.now() - started) / 1000);
      results.push({ name: suite.name, status, seconds });
      console.log(`${status === 'pass' ? '✓' : '✗'} ${suite.name} — ${status} (${seconds}s)`);
      if (status !== 'pass') {
        const lines = readFileSync(file, 'utf8').split('\n');
        const failed = lines.filter((l) => l.includes('✗'));
        console.log((failed.length ? failed : lines.slice(-25)).slice(0, 25).map((l) => `    ${l}`).join('\n'));
      }
    }
  }));
} finally {
  await pg.stop();
}

const failed = results.filter((r) => r.status !== 'pass');
const summary = `Shard ${shard}/${total}: ${results.length - failed.length} passed, ${failed.length} failed in ${Math.round((Date.now() - startedAt) / 1000)}s`;
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [summary, ...results.map((r) => `${r.status === 'pass' ? '✓' : '✗'} ${r.name} — ${r.status} (${r.seconds}s)`)];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('  \n')}\n`);
}
for (const f of failed) console.log(`::error::e2e suite failed: ${f.name} (${f.status})`);
process.exit(failed.length ? 1 : 0);
