import { mkdir, readFile, rm, writeFile, chmod } from 'fs/promises';
import * as path from 'path';
import { localDataDir } from '@eduscola/bus';
import { resolveStoragePath } from './storage-key';

/**
 * Files for one local installation. They live under LOCAL_DATA_DIR/files,
 * which the operator points outside the application directory.
 * A companion `.meta.json` stores the content type. The bytes themselves
 * are not world-readable (0640, best effort on platforms that honour it).
 */

export interface StoredObject {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

export function localFilesRoot(): string {
  const override = process.env.LOCAL_FILES_DIR?.trim();
  return override ? path.resolve(override) : path.join(localDataDir(), 'files');
}

async function restrict(target: string, mode: number): Promise<void> {
  try {
    await chmod(target, mode);
  } catch {
    // Windows ACLs are applied by the installation scripts. A chmod failure
    // there must not refuse a write the process was otherwise allowed to do.
  }
}

function metaPath(file: string): string {
  return `${file}.meta.json`;
}

function filenameOf(key: string): string {
  const base = key.split('/').pop() ?? 'file';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'file';
}

export async function localUpload(key: string, buffer: Buffer, contentType: string): Promise<void> {
  const root = localFilesRoot();
  const file = resolveStoragePath(root, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
  await restrict(path.dirname(file), 0o750);
  await restrict(root, 0o750);
  const type = contentType.replace(/[\r\n]/g, '').slice(0, 200) || 'application/octet-stream';
  await writeFile(file, buffer, { mode: 0o640 });
  await restrict(file, 0o640);
  await writeFile(metaPath(file), JSON.stringify({ contentType: type }), { mode: 0o640 });
  await restrict(metaPath(file), 0o640);
}

export async function localDownload(key: string): Promise<Buffer> {
  return (await localRead(key)).buffer;
}

export async function localRead(key: string): Promise<StoredObject> {
  const file = resolveStoragePath(localFilesRoot(), key);
  const buffer = await readFile(file);
  let contentType = 'application/octet-stream';
  try {
    const meta = JSON.parse(await readFile(metaPath(file), 'utf8')) as { contentType?: unknown };
    if (typeof meta.contentType === 'string' && meta.contentType && !/[\r\n]/.test(meta.contentType)) {
      contentType = meta.contentType;
    }
  } catch {
    // A file written without a sidecar is still readable.
  }
  return { buffer, contentType, filename: filenameOf(key) };
}

export async function localDelete(key: string): Promise<void> {
  const file = resolveStoragePath(localFilesRoot(), key);
  await rm(file, { force: true });
  await rm(metaPath(file), { force: true });
}
