import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadDotenv, deploymentMode, signStoredFileToken } from '@eduscola/bus';
import { localDelete, localDownload, localRead, localUpload, type StoredObject } from './local-file-storage';
import { assertStorageKey } from './storage-key';

// See lib/redis.ts for why this runs here rather than relying solely on each
// entrypoint's own loadDotenv() call. The driver itself is chosen later, on
// each call, so a test (or a local env file loaded by the entrypoint) can
// still decide the driver after this module has been imported.
loadDotenv(process.cwd());

/**
 * Object storage for generated PDFs and other large blobs.
 *
 * Two adapters, one function surface (`uploadFile` / `downloadFile` /
 * `getFileUrl` / `deleteFile`):
 *
 *   - `s3`    — the existing MinIO client. This is what a hosted install uses
 *     when MINIO_* is set. URLs are presigned against the private bucket.
 *   - `local` — a directory under LOCAL_DATA_DIR. This is the local-install
 *     default. URLs are short-lived HMAC tokens served by the gateway.
 *   - `none`  — neither is configured. Callers keep their previous fallback
 *     (template bytes in Postgres, workers returning `stored: false`).
 *
 * `STORAGE_DRIVER=s3|local|none` forces the choice. Otherwise a local
 * installation uses the directory, and a cloud installation uses MinIO when
 * the three MINIO_* variables are present.
 */
export type StorageDriverName = 's3' | 'local' | 'none';

function minioEnv(): { endpoint: string; accessKey: string; secretKey: string; bucket: string } | null {
  const endpoint = process.env.MINIO_ENDPOINT?.trim() ?? '';
  const accessKey = process.env.MINIO_ACCESS_KEY?.trim() ?? '';
  const secretKey = process.env.MINIO_SECRET_KEY?.trim() ?? '';
  if (!endpoint || !accessKey || !secretKey) return null;
  return { endpoint, accessKey, secretKey, bucket: process.env.MINIO_BUCKET?.trim() || 'eduscola-documents' };
}

export function storageDriverName(): StorageDriverName {
  const forced = (process.env.STORAGE_DRIVER ?? '').trim().toLowerCase();
  if (forced === 's3' || forced === 'local' || forced === 'none') return forced;
  if (deploymentMode() === 'local') return 'local';
  return minioEnv() ? 's3' : 'none';
}

export function storageConfigured(): boolean {
  return storageDriverName() !== 'none';
}

/** Bucket name. Kept for the infrastructure probe script. Local mode does not use it. */
export function storageBucket(): string {
  return process.env.MINIO_BUCKET?.trim() || 'eduscola-documents';
}

export const BUCKET = process.env.MINIO_BUCKET?.trim() || 'eduscola-documents';

let client: S3Client | null = null;
function s3(): S3Client {
  const env = minioEnv();
  if (!env) throw new Error('MinIO is not configured (set MINIO_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY)');
  if (!client) {
    client = new S3Client({
      endpoint: env.endpoint,
      region: 'us-east-1', // MinIO ignores region but the SDK requires one
      forcePathStyle: true,
      credentials: { accessKeyId: env.accessKey, secretAccessKey: env.secretKey },
    });
  }
  return client;
}

function requireDriver(): Exclude<StorageDriverName, 'none'> {
  const driver = storageDriverName();
  if (driver === 'none') throw new Error('Object storage is not configured');
  if (driver === 's3' && !minioEnv()) {
    throw new Error('MinIO is not configured (set MINIO_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY)');
  }
  return driver;
}

function fileUrlBase(): string {
  const explicit = process.env.PUBLIC_APP_URL?.trim() || process.env.WEB_ORIGIN?.trim();
  if (explicit) return explicit.replace(/\/$/, '').split(',')[0].trim();
  const port = process.env.GATEWAY_PORT ?? '4010';
  return `http://127.0.0.1:${port}`;
}

/** Upload a buffer under `key` (e.g. `school_code/pdf/enrollment/123.pdf`). */
export async function uploadFile(key: string, buffer: Buffer, contentType: string): Promise<void> {
  const safe = assertStorageKey(key);
  const driver = requireDriver();
  if (driver === 'local') {
    await localUpload(safe, buffer, contentType);
    return;
  }
  await s3().send(new PutObjectCommand({ Bucket: storageBucket(), Key: safe, Body: buffer, ContentType: contentType }));
}

/** Fetch an object's bytes directly (small files only — prefer getFileUrl for anything a browser downloads). */
export async function downloadFile(key: string): Promise<Buffer> {
  const safe = assertStorageKey(key);
  const driver = requireDriver();
  if (driver === 'local') return localDownload(safe);
  const res = await s3().send(new GetObjectCommand({ Bucket: storageBucket(), Key: safe }));
  const chunks: Uint8Array[] = [];
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Bytes plus the stored content type. Used by the authenticated download route. */
export async function readStoredObject(key: string): Promise<StoredObject> {
  const safe = assertStorageKey(key);
  const driver = requireDriver();
  if (driver === 'local') return localRead(safe);
  const res = await s3().send(new GetObjectCommand({ Bucket: storageBucket(), Key: safe }));
  const chunks: Uint8Array[] = [];
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  const filename = safe.split('/').pop() ?? 'file';
  return {
    buffer: Buffer.concat(chunks),
    contentType: res.ContentType || 'application/octet-stream',
    filename,
  };
}

/**
 * A time-limited download URL. The object is never world-readable.
 * S3: a presigned URL. Local: an HMAC token the gateway exchanges for bytes.
 * Default 15 minutes.
 */
export async function getFileUrl(key: string, expiresIn = 900): Promise<string> {
  const safe = assertStorageKey(key);
  const driver = requireDriver();
  if (driver === 'local') {
    const secret = process.env.AUTH_SECRET?.trim() ?? '';
    const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
    const token = signStoredFileToken(safe, expiresAt, secret);
    return `${fileUrlBase()}/storage/object?token=${encodeURIComponent(token)}`;
  }
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: storageBucket(), Key: safe }), { expiresIn });
}

export async function deleteFile(key: string): Promise<void> {
  const safe = assertStorageKey(key);
  const driver = requireDriver();
  if (driver === 'local') {
    await localDelete(safe);
    return;
  }
  await s3().send(new DeleteObjectCommand({ Bucket: storageBucket(), Key: safe }));
}
