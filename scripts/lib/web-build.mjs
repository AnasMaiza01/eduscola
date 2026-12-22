/**
 * Production builds of apps/web and apps/admin for the tests, kept under test-results/web-builds by a hash
 * of everything that goes into them (the app's files, the lock file, the VITE_* variables): a build is
 * reused only when it would come out the same. Suites that differ only by their gateway URL share one,
 * built with a placeholder that is replaced when it is served or copied.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const GATEWAY_PLACEHOLDER = 'http://gateway-placeholder.invalid';
const CACHE = resolve('test-results/web-builds');
const NOT_INPUTS = /^(node_modules|dist.*|tests)$/;
const KEEP = 8;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory()) yield* files(join(dir, entry.name));
    else yield join(dir, entry.name);
  }
}

function key(app, vite) {
  const hash = createHash('sha256').update(JSON.stringify(vite));
  const root = resolve('apps', app);
  const inputs = readdirSync(root).filter((name) => !NOT_INPUTS.test(name)).sort().flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? [...files(path)] : [path];
  });
  for (const file of [resolve('package-lock.json'), ...inputs]) hash.update(`\0${file}\0`).update(readFileSync(file));
  return `${app}-${hash.digest('hex').slice(0, 20)}`;
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

/** The directory of the build of `app` with these VITE_* variables (read-only: copy it to change it). */
export async function builtApp(app, env = process.env) {
  const vite = Object.entries({ ...env, VITE_GATEWAY_URL: GATEWAY_PLACEHOLDER }).filter(([k]) => k.startsWith('VITE_')).sort();
  mkdirSync(CACHE, { recursive: true });
  const dir = join(CACHE, key(app, vite));
  const lock = `${dir}.lock`;
  for (;;) {
    if (existsSync(dir)) {
      utimesSync(dir, new Date(), new Date());
      return dir;
    }
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let owner = 0;
      try { owner = Number(readFileSync(lock, 'utf8')); } catch { /* just released */ }
      if (owner && !alive(owner)) rmSync(lock, { force: true });
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const building = `${dir}.${process.pid}`;
  try {
    if (!existsSync(dir)) {
      const code = await new Promise((done) => {
        spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build', '--outDir', building, '--emptyOutDir', '--logLevel', 'error'], {
          cwd: resolve('apps', app), stdio: 'inherit', env: { ...env, ...Object.fromEntries(vite) },
        }).on('error', () => done(127)).on('exit', done);
      });
      if (code !== 0) throw new Error(`the build of apps/${app} failed (${code})`);
      renameSync(building, dir);
    }
  } finally {
    rmSync(building, { recursive: true, force: true });
    rmSync(lock, { force: true });
  }
  const old = readdirSync(CACHE).filter((n) => /-[0-9a-f]{20}$/.test(n)).map((n) => join(CACHE, n))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).slice(KEEP);
  for (const path of old) rmSync(path, { recursive: true, force: true });
  return dir;
}
