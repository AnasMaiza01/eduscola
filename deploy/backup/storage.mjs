/**
 * Where the application may keep files. A new place must be registered in storage.json, and covered by the
 * backup, before the code that writes there passes the tests (scripts/storage-registry.test.mjs).
 * At run time, files the application left in its own release folder are reported: they are in no backup and
 * the next deployment leaves them behind.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const registry = JSON.parse(readFileSync(new URL('./storage.json', import.meta.url), 'utf8'));

/** Files under `dir`, relative, without dependencies and without the registered scratch folders. */
export function filesUnder(dir, skip = ['node_modules', ...registry.scratch]) {
  const out = [];
  const walk = (at) => {
    for (const e of readdirSync(path.join(dir, at), { withFileTypes: true })) {
      if (skip.includes(e.name)) continue;
      const p = path.join(at, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk('');
  return out.sort();
}

/** Files that were not there when the release was activated. */
export function strayFiles(release) {
  const list = path.join(release, '.release-files');
  if (!existsSync(list)) return [];
  const known = new Set(readFileSync(list, 'utf8').split('\n'));
  return filesUnder(release).filter((f) => !known.has(f) && f !== '.release-files');
}

/** Registered persistent folders and buckets that the backup's configuration leaves out. */
export function uncoveredLocations({ dirs, buckets }, locations = registry.persistent) {
  const inside = (p) => dirs.some((d) => p === d || p.startsWith(`${d}/`));
  return locations.filter((l) => (l.kind === 'bucket' ? !buckets.includes(l.name) : l.kind === 'directory' ? !inside(l.path) : false)).map((l) => l.name ?? l.path);
}

const WRITES = /\b(?:writeFile|appendFile|createWriteStream|copyFile|cp|mkdtemp|mkdir|rename|symlink)(?:Sync)?\s*\(|\b(?:PutObject|CreateBucket|CopyObject|CreateMultipartUpload)Command\b|\bnew\s+S3Client\b/;
/** Pure: source files that write somewhere nobody registered, and registrations with nothing behind them. */
export function unregisteredWriters(sources, writers = registry.writers) {
  const writing = sources.filter((s) => WRITES.test(s.text)).map((s) => s.file);
  return { missing: writing.filter((f) => !(f in writers)), stale: Object.keys(writers).filter((f) => !writing.includes(f)) };
}
