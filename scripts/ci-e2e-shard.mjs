#!/usr/bin/env node
/**
 * Run one CI shard of the backend e2e suites.
 *
 *   node scripts/ci-e2e-shard.mjs <shard> <total>          run shard 1..total
 *   node scripts/ci-e2e-shard.mjs <shard> <total> --list   only print its suites
 *
 * Suites are discovered from apps/server/src, so a new one is picked up without
 * editing CI; a suite file with no `e2e:*` script in package.json is an error.
 * E2E_EXCLUDE (comma-separated script names) leaves suites out of every shard.
 * A failing suite does not stop the shard: all run, then the exit code is 1.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';

const SUITE_TIMEOUT_MS = Number(process.env.E2E_SUITE_TIMEOUT_MS ?? 15 * 60_000);
// Slow suites (they build the web app or render documents): dealt out first so
// they spread across shards instead of piling up in one.
const HEAVY = ['cookie', 'documents', 'frontend-sso', 'frontend-teams', 'legal', 'pages', 'recette', 'seo', 'website'];

// Settings a suite needs and does not set itself (a developer's .env used to hide it).
const SUITE_ENV = {
  // Puts its tenants on a tier with PUT /subscription, which is off by default.
  'e2e:marketing': { SELF_SERVICE_TIER_CHANGE: 'true' },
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

const [shard, total] = process.argv.slice(2, 4).map(Number);
if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) {
  console.error('usage: ci-e2e-shard.mjs <shard 1..total> <total> [--list]');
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
  return { name, heavy: HEAVY.includes(file.replace(/\.e2e\.ts$/, '')) };
});

const kept = suites.filter((s) => !excluded.includes(s.name));
kept.sort((a, b) => Number(b.heavy) - Number(a.heavy) || a.name.localeCompare(b.name));
const mine = kept.filter((_, i) => i % total === shard - 1).map((s) => s.name);

console.log(`Shard ${shard}/${total}: ${mine.length} of ${kept.length} suites`);
if (process.argv.includes('--list')) {
  console.log(mine.join('\n'));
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

async function run(name) {
  const env = { ...process.env, ...SUITE_ENV[name] };
  const smtp = NEEDS_SMTP.includes(name) ? await smtpSink() : null;
  if (smtp) Object.assign(env, { MAIL_HOST: '127.0.0.1', MAIL_PORT: String(smtp.address().port) });
  try {
    return await spawnSuite(name, env);
  } finally {
    smtp?.close();
  }
}

function spawnSuite(name, env) {
  return new Promise((resolve) => {
    // Own process group, so a timeout also stops ts-node and what it spawned.
    const child = spawn('npm', ['run', name], { stdio: 'inherit', detached: true, env });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid, 'SIGKILL');
    }, SUITE_TIMEOUT_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(timedOut ? 'timeout' : code === 0 ? 'pass' : `exit ${code}`);
    });
  });
}

const results = [];
for (const name of mine) {
  console.log(`::group::${name}`);
  const started = Date.now();
  const status = await run(name);
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log('::endgroup::');
  console.log(`${status === 'pass' ? '✓' : '✗'} ${name} — ${status} (${seconds}s)`);
  results.push({ name, status, seconds });
}

const failed = results.filter((r) => r.status !== 'pass');
const lines = [
  `Shard ${shard}/${total}: ${results.length - failed.length} passed, ${failed.length} failed`,
  ...results.map((r) => `${r.status === 'pass' ? '✓' : '✗'} ${r.name} — ${r.status} (${r.seconds}s)`),
];
console.log(`\n${lines.join('\n')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('  \n')}\n`);
for (const f of failed) console.log(`::error::e2e suite failed: ${f.name} (${f.status})`);
process.exit(failed.length ? 1 : 0);
