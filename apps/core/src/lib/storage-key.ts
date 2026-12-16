import * as path from 'path';

/** Tenant id shape used by the control plane (`t_<id>`). The first key segment must match. */
const TENANT_ID = /^[a-z][a-z0-9_]{0,40}$/;

/**
 * A storage key is `<tenantId>/<rest>`. The tenant segment is what isolates
 * one school's files from another's. `..`, absolute paths and empty segments
 * are rejected before the key is joined onto a directory.
 */
export function assertStorageKey(key: string): string {
  if (typeof key !== 'string' || key.length === 0 || key.length > 512) throw new Error('invalid storage key');
  if (key.includes('\0') || key.includes('\\') || key.startsWith('/')) throw new Error('invalid storage key');
  const parts = key.split('/');
  if (parts.length < 2) throw new Error('storage key must be tenant-scoped');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) throw new Error('invalid storage key');
  if (!TENANT_ID.test(parts[0])) throw new Error('storage key must be tenant-scoped');
  return parts.join('/');
}

/** Absolute path of a key under `root`, still inside `root`. */
export function resolveStoragePath(root: string, key: string): string {
  const safe = assertStorageKey(key);
  const base = path.resolve(root);
  const full = path.resolve(base, ...safe.split('/'));
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error('invalid storage key');
  return full;
}
