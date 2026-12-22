#!/usr/bin/env node
/**
 * The browser suite: `npm run test:e2e [-- --jobs n] [playwright arguments, e.g. a spec name or -g "text"]`.
 *
 * Builds apps/web and apps/admin (or reuses the build of the same sources), then runs `--jobs` Playwright shards side by side. Each shard
 * has its own database (a copy of a migrated template), backend, ports and seeded school, so nothing a
 * spec changes is seen by another shard. Chromium only. Artifacts are kept for failures only.
 */
import { spawn } from 'node:child_process';
import { cpSync, createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { migrateControlPlane, startTestPostgres } from './lib/test-postgres.mjs';
import { builtApp } from './lib/web-build.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--jobs');
const asked = at >= 0 ? Number(args.splice(at, 2)[1]) : 0;
// One named spec does not need four stacks.
const jobs = asked || (args.length ? 1 : Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3))));
const TEMPLATE = 'ui_template';
const startedAt = Date.now();
const elapsed = () => `${Math.round((Date.now() - startedAt) / 1000)}s`;

mkdirSync('test-results', { recursive: true });
rmSync('test-results/ui-blob', { recursive: true, force: true });
const pg = await startTestPostgres();
const children = new Set();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    // Playwright stops its own servers.
    await Promise.all([...children].map((c) => new Promise((done) => { c.on('exit', done); c.kill('SIGINT'); })));
    await pg.stop();
    process.exit(130);
  });
}

/** Free ports, all held at once so that no two are the same. */
async function freePorts(count) {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise((done, fail) => {
    const server = createServer().on('error', fail).listen(0, () => done(server));
  })));
  const ports = servers.map((server) => server.address().port);
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  return ports;
}

function shard(i, databaseUrl, web, admin, ports) {
  const child = spawn(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'test', `--shard=${i}/${jobs}`, '--pass-with-no-tests', ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env, DATABASE_URL: databaseUrl, E2E_UI_SHARD: String(i), E2E_UI_WEB_DIST: web, E2E_UI_ADMIN_DIST: admin,
      E2E_UI_GATEWAY_PORT: ports[0], E2E_UI_WEB_PORT: ports[1], E2E_UI_GRAPH_MOCK_PORT: ports[2], E2E_UI_ADMIN_APP_PORT: ports[3],
    },
  });
  children.add(child);
  child.stdout.pipe(createWriteStream(`test-results/ui-shard-${i}.log`)); // the merged report below is the readable one
  return new Promise((done) => child.on('exit', (code) => {
    children.delete(child);
    console.log(`shard ${i}/${jobs}: exit ${code} (${elapsed()})`);
    done(code ?? 1);
  }));
}

let failed = 1;
try {
  const [web, admin] = await Promise.all([
    builtApp('web', { ...process.env, VITE_SSO_GOOGLE: 'true', VITE_SSO_MICROSOFT: 'true' }),
    builtApp('admin'),
    pg.create(TEMPLATE).then(migrateControlPlane),
  ]);
  console.log(`apps built, database ready (${elapsed()}); ${jobs} shard(s)`);
  const ports = (await freePorts(jobs * 4)).map(String);
  const databases = [];
  for (let i = 1; i <= jobs; i++) databases.push(await pg.create(`ui_${i}`, TEMPLATE));
  const codes = await Promise.all(databases.map((url, i) => shard(i + 1, url, web, admin, ports.slice(i * 4, i * 4 + 4))));
  failed = codes.some(Boolean) ? 1 : 0;
  for (let i = 1; i <= jobs; i++) {
    const zip = `report-${i}.zip`;
    if (existsSync(`test-results/ui-blob/${i}/${zip}`)) cpSync(`test-results/ui-blob/${i}/${zip}`, `test-results/ui-blob/all/${zip}`);
  }
  if (!existsSync('test-results/ui-blob/all')) throw new Error('no shard produced a report: see test-results/ui-shard-*.log');
  const report = spawn(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'merge-reports', '--reporter', 'list,html', 'test-results/ui-blob/all'], {
    stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_HTML_OPEN: 'never' },
  });
  await new Promise((done) => report.on('exit', done));
  console.log(`browser suite: ${failed ? 'FAILED' : 'passed'} in ${elapsed()}`);
} finally {
  await pg.stop();
}
process.exit(failed);
