#!/usr/bin/env node
/**
 * Production runs a release: a commit, built in a folder of its own that nobody edits. The development
 * checkout is only where releases are made from. Procedure: deploy/release/README.md. Run as root.
 *
 *   check                     read-only: does anything in production still run from a checkout?
 *   build [REF]               make a release from a commit (default HEAD); uncommitted changes are left out
 *   activate ID               point `current` at a release. Running processes keep theirs until restarted
 *   adopt [--apply]           once: move PM2's configuration, settings and the cron job over to releases
 *   list
 *   rollback [ID] [--apply]   previous release: code and web pages. The database is not changed
 *   prune [--keep N]          delete old releases (default: keep 3), never one still in use
 *
 * ./deploy.sh does build, activate and prune by itself once production has been adopted.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { filesUnder } from '../backup/storage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Under /root, and not hidden: the Chromium that prints PDFs is a snap and can read nothing else.
const ROOT = process.env.EDUSCOLA_RELEASES || '/root/eduscola-prod';
const CURRENT = path.join(ROOT, 'current');
const PM2_CONF = process.env.EDUSCOLA_PM2_CONF || '/root/eduscola2-prod.config.cjs';
const ENV_FILE = process.env.EDUSCOLA_PROD_ENV_FILE || '/root/.config/eduscola2/production.env';
const CRON = process.env.EDUSCOLA_CRON_JOB || '/etc/cron.hourly/eduscola-tenant-certs';
const MAIN_APP = 'eduscola2-prod';
const WEB = [['apps/web/dist', '/var/www/eduscola.net'], ['apps/admin/dist', '/var/www/eduscola-backoffice']];

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const log = (m) => console.error(`[release] ${m}`); // stdout is only for what deploy.sh reads
const fail = (m) => { throw new Error(m); };
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) fail(`${cmd} ${argv[0]} failed${r.stderr ? `: ${r.stderr.trim().split('\n').slice(-5).join('\n')}` : ''}`);
  return (r.stdout ?? '').trim();
}

const releases = () => (existsSync(path.join(ROOT, 'releases')) ? readdirSync(path.join(ROOT, 'releases')).filter((n) => !n.startsWith('.')).sort() : []);
const dirOf = (id) => (releases().includes(id) ? path.join(ROOT, 'releases', id) : fail(`no release ${id}`));
const currentId = () => (existsSync(CURRENT) ? path.basename(realpathSync(CURRENT)) : null);
const ecosystem = () => createRequire(import.meta.url)(PM2_CONF).apps;
/** Every checkout of the repository a release was made from: the places people edit. */
const checkouts = (repo) => run('git', ['-C', repo, 'worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
const sourceRepo = () => (existsSync(path.join(HERE, '../../.release')) ? JSON.parse(readFileSync(path.join(HERE, '../../.release'), 'utf8')).source : run('git', ['-C', HERE, 'rev-parse', '--show-toplevel']));
/** The main checkout, also when started from a linked worktree: its .env is the one production falls back to. */
const mainCheckout = () => path.dirname(run('git', ['-C', sourceRepo(), 'rev-parse', '--path-format=absolute', '--git-common-dir']));
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/** Pure: what is wrong with how production runs. `apps`: ecosystem entries; `running`: { name, cwd }; `jobs`: { file, text }. */
export function violations({ apps, running, jobs, editable, root, resolve = real }) {
  const within = (p, dirs) => dirs.some((d) => resolve(p) === d || resolve(p).startsWith(`${d}/`));
  const out = [];
  for (const a of apps) {
    if (a.cwd !== `${root}/current`) out.push(`${a.name}: the PM2 configuration starts it in ${a.cwd}`);
    if (!a.env?.EDUSCOLA_ENV_FILE) out.push(`${a.name}: settings missing from its configuration are read from the .env of its folder`);
    else if (within(a.env.EDUSCOLA_ENV_FILE, editable)) out.push(`${a.name}: reads its settings from a checkout`);
  }
  for (const p of running) if (within(p.cwd, editable)) out.push(`${p.name}: running from ${p.cwd}`);
  for (const j of jobs) {
    for (const m of j.text.matchAll(/^(?!\s*#).*?(\/[\w./-]*eduscola2[\w./-]*)/gm)) if (within(m[1], editable)) out.push(`${j.file}: runs ${m[1]}`);
  }
  return out;
}

/** Processes started by PM2, with the folder each one is really in. */
function runningApps() {
  const names = new Set(ecosystem().map((a) => a.name));
  const text = run('pm2', ['jlist']);
  return JSON.parse(text.slice(text.indexOf('['))).filter((p) => names.has(p.name) && p.pid)
    .map((p) => ({ name: p.name, pid: p.pid, cwd: readlinkSync(`/proc/${p.pid}/cwd`) }));
}
function jobFiles() {
  const out = [{ file: 'root crontab', text: spawnSync('crontab', ['-l'], { encoding: 'utf8' }).stdout ?? '' }];
  for (const dir of ['/etc/cron.d', '/etc/cron.hourly', '/etc/cron.daily', '/etc/cron.weekly', '/etc/cron.monthly', '/etc/systemd/system']) {
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile()) out.push({ file: path.join(dir, e.name), text: readFileSync(path.join(dir, e.name), 'utf8') });
  }
  return out;
}
function check() {
  const found = violations({ apps: ecosystem(), running: runningApps(), jobs: jobFiles(), editable: checkouts(sourceRepo()), root: ROOT });
  for (const v of found) log(`✗ ${v}`);
  if (found.length) fail(`${found.length} place(s) where an edit in a checkout reaches production without a deployment`);
  log(`production runs only release ${currentId()}`);
}

function build(ref = 'HEAD') {
  const source = sourceRepo();
  const commit = run('git', ['-C', source, 'rev-parse', '--verify', `${ref}^{commit}`]);
  const dirty = run('git', ['-C', source, 'status', '--porcelain']).split('\n').filter(Boolean).length;
  if (dirty && ref === 'HEAD') log(`${dirty} uncommitted change(s) in ${source} are NOT part of this release`);
  const id = `${stamp()}-${commit.slice(0, 8)}`;
  const tmp = path.join(ROOT, 'releases', `.building-${id}`);
  mkdirSync(tmp, { recursive: true, mode: 0o755 });
  try {
    run('bash', ['-o', 'pipefail', '-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', '_', source, commit, tmp]);
    // Its own dependencies, from the lock file: the checkout's node_modules can change at any time.
    run('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: tmp, stdio: ['ignore', 2, 2] });
    // Generating the clients connects to nothing, but the configuration insists on an address.
    run('npm', ['run', 'prisma:generate'], { cwd: tmp, stdio: ['ignore', 2, 2], env: { ...process.env, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' } });
    writeFileSync(path.join(tmp, '.release'), JSON.stringify({ id, commit, source: mainCheckout(), builtAt: new Date().toISOString() }, null, 1));
    renameSync(tmp, path.join(ROOT, 'releases', id));
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  log(`release ${id} is ready, not in use yet`);
  console.log(path.join(ROOT, 'releases', id));
}

function activate(id = fail('which release?')) {
  const dir = dirOf(id);
  // What belongs here. Any other file that appears later was written by the application, and is in no backup.
  const list = path.join(dir, '.release-files');
  if (!existsSync(list)) writeFileSync(list, filesUnder(dir).join('\n'));
  rmSync(`${CURRENT}.new`, { force: true });
  symlinkSync(dir, `${CURRENT}.new`);
  renameSync(`${CURRENT}.new`, CURRENT); // atomic: there is always a current release
  log(`current → ${id}`);
}

const parseEnv = (text) => new Map(text.split('\n').map((l) => /^([A-Za-z_]\w*)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2]]));

/** Pure: settings production uses today that are in no file of its own. */
export function strandedSettings({ configured, dotenv, running, usedInCode }) {
  const out = new Map([...dotenv].filter(([k]) => !(k in configured)));
  // PM2 remembers variables of the shell that once started the application; a clean start forgets them.
  for (const [k, v] of Object.entries(running)) if (!(k in configured) && usedInCode.has(k) && v !== 'undefined') out.set(k, v);
  return out;
}

function adopt() {
  if (!currentId()) fail('build and activate a release first');
  const repo = mainCheckout();
  const text = readFileSync(PM2_CONF, 'utf8');
  const main = ecosystem().find((a) => a.name === MAIN_APP) ?? fail(`${PM2_CONF} has no ${MAIN_APP}`);
  const proc = runningApps().find((p) => p.name === MAIN_APP) ?? fail(`${MAIN_APP} is not running: its current settings cannot be read`);
  const running = Object.fromEntries(readFileSync(`/proc/${proc.pid}/environ`, 'utf8').split('\0').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const code = run('git', ['-C', repo, 'grep', '-hoE', 'process\\.env\\.[A-Z][A-Z0-9_]*', '--', 'apps/core/src', 'apps/gateway/src', 'apps/server/src', 'packages', 'plugins']);
  const usedInCode = new Set(code.split('\n').map((l) => l.slice(12)));
  const settings = strandedSettings({ configured: main.env, dotenv: parseEnv(readFileSync(path.join(repo, '.env'), 'utf8')), running, usedInCode });

  let conf = text;
  for (const cwd of new Set(ecosystem().map((a) => a.cwd))) conf = conf.replaceAll(`cwd: '${cwd}'`, `cwd: '${CURRENT}'`);
  if (!main.env.EDUSCOLA_ENV_FILE) conf = conf.replace(/^(\s*)NODE_ENV: 'production',/m, (l, pad) => `${l}\n${pad}// Settings not listed here come from this file, never from a checkout's .env.\n${pad}EDUSCOLA_ENV_FILE: '${ENV_FILE}',`);
  const cron = existsSync(CRON) ? readFileSync(CRON, 'utf8') : null;
  const newCron = cron?.replace(/^(?!\s*#)(.*?)\/[\w./-]*(\/scripts\/sync-tenant-certs\.sh)/gm, `$1${CURRENT}$2`);

  // Judge the result as `check` will, before anything is written.
  const trialDir = mkdtempSync(path.join(tmpdir(), 'adopt-'));
  const trial = path.join(trialDir, 'trial.cjs');
  writeFileSync(trial, conf, { mode: 0o600 });
  let left;
  try {
    left = violations({ apps: createRequire(import.meta.url)(trial).apps, running: [], jobs: cron === null ? [] : [{ file: CRON, text: newCron }], editable: checkouts(repo), root: ROOT });
  } finally {
    rmSync(trialDir, { recursive: true, force: true });
  }
  if (left.length) fail(`${PM2_CONF} is not laid out as expected; nothing was written:\n  ${left.join('\n  ')}`);

  log(`${ENV_FILE}: ${settings.size} setting(s) production uses that are in no file of its own: ${[...settings.keys()].join(', ')}`);
  log(`${PM2_CONF}: start in ${CURRENT}, read ${ENV_FILE}`);
  if (cron !== null) log(`${CRON}: run the script of the current release`);
  if (!flag('--apply')) return void log('nothing was changed. Run again with --apply');
  const keep = path.join(ROOT, 'before-adopt', stamp());
  mkdirSync(keep, { recursive: true, mode: 0o700 });
  for (const f of [PM2_CONF, ENV_FILE, CRON]) if (existsSync(f)) copyFileSync(f, path.join(keep, path.basename(f)));
  const write = (file, body, mode) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, body, { mode });
    chmodSync(`${file}.tmp`, mode);
    renameSync(`${file}.tmp`, file);
  };
  write(ENV_FILE, `# Production settings that ${PM2_CONF} does not list. Root only.\n${[...settings].map(([k, v]) => `${k}=${v}`).join('\n')}\n`, 0o600);
  write(PM2_CONF, conf, statSync(PM2_CONF).mode & 0o777);
  if (cron !== null && newCron !== cron) {
    const mode = statSync(CRON).mode & 0o777;
    // Not through a temporary name beside it: cron would run that too.
    writeFileSync(CRON, newCron, { mode });
  }
  const names = ecosystem().map((a) => a.name).join(' ');
  log(`written; the previous files are in ${keep}. Nothing was restarted. PM2 keeps an application's folder across a restart, so in the agreed window:\n  pm2 delete ${names} && pm2 start ${PM2_CONF} && pm2 save`);
}

function rollback() {
  const current = currentId() ?? fail('no release is in use');
  const id = args.slice(1).find((a) => !a.startsWith('--')) ?? releases().filter((r) => r < current && existsSync(path.join(ROOT, 'releases', r, '.release-files'))).at(-1) ?? fail('there is no earlier release');
  const dir = dirOf(id);
  for (const [from] of WEB) if (!existsSync(path.join(dir, from, 'index.html'))) fail(`release ${id} was never fully built`);
  const names = ecosystem().map((a) => a.name);
  if (!flag('--apply')) return void log(`would go from ${current} to ${id}: code, web pages, and a restart of ${names.join(', ')}. Migrations stay applied. Run again with --apply`);
  activate(id);
  for (const [from, to] of WEB) run('rsync', ['-a', '--delete', `${path.join(dir, from)}/`, `${to}/`]);
  run('pm2', ['restart', ...names], { stdio: ['ignore', 2, 2] });
  log(`production is back on ${id}`);
}

function prune() {
  const keep = Number(args[args.indexOf('--keep') + 1]) || 3;
  const used = new Set(readdirSync('/proc').filter((p) => /^\d+$/.test(p)).map((p) => { try { return readlinkSync(`/proc/${p}/cwd`); } catch { return ''; } }));
  const old = releases().filter((r) => r !== currentId()).slice(0, -(keep - 1) || undefined);
  for (const id of old) {
    const dir = dirOf(id);
    if ([...used].some((u) => u === dir || u.startsWith(`${dir}/`))) { log(`${id} is still in use: kept`); continue; }
    rmSync(dir, { recursive: true, force: true });
    log(`${id} deleted`);
  }
}

const commands = { check, build: () => build(args[1]), activate: () => activate(args[1]), adopt, rollback, prune, list: () => releases().forEach((r) => console.log(`${r}${r === currentId() ? '  ← current' : ''}`)) };
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!commands[args[0]]) {
      console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
      process.exit(args[0] ? 2 : 0);
    }
    commands[args[0]]();
  } catch (err) {
    console.error(`[release] STOPPED: ${err.message}`);
    process.exit(1);
  }
}
