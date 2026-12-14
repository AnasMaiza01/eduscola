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

const SUITE_TIMEOUT_MS = Number(process.env.E2E_SUITE_TIMEOUT_MS ?? 15 * 60_000);
// Slow suites (they build the web app or render documents): dealt out first so
// they spread across shards instead of piling up in one.
const HEAVY = ['cookie', 'documents', 'frontend-sso', 'frontend-teams', 'legal', 'pages', 'recette', 'seo', 'website'];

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

function run(name) {
  return new Promise((resolve) => {
    // Own process group, so a timeout also stops ts-node and what it spawned.
    const child = spawn('npm', ['run', name], { stdio: 'inherit', detached: true });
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
