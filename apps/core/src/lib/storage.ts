import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadDotenv } from '@eduscola/bus';

// See lib/redis.ts for why this runs here rather than relying solely on each
// entrypoint's own loadDotenv() call — module-level `process.env.MINIO_*`
// reads below would otherwise run before that call does.
loadDotenv(process.cwd());

/**
 * Self-hosted object storage (MinIO, S3-compatible) for student documents,
 * photos, generated PDFs and templates. OPT-IN and fail-open, matching every
 * other integration in this codebase (Mail/Teams/Moodle/Sentry): unset
 * MINIO_* env vars → `storageConfigured()` is false and callers fall back to
 * whatever they did before (e.g. documents__document_type.template_data
 * already stores template bytes directly in Postgres — see the document
 * template-upload feature — and keeps doing so; storage.ts is additive
 * capacity for NEW large-object use, not a forced migration of that).
 *
 * `forcePathStyle: true` is required for MinIO (and any non-AWS S3-compatible
 * endpoint) — virtual-hosted-style bucket URLs need real DNS wildcarding,
 * which a self-hosted MinIO on one hostname doesn't have.
 */
const ENDPOINT = process.env.MINIO_ENDPOINT?.trim();
const ACCESS_KEY = process.env.MINIO_ACCESS_KEY?.trim();
const SECRET_KEY = process.env.MINIO_SECRET_KEY?.trim();
export const BUCKET = process.env.MINIO_BUCKET?.trim() || 'eduscola-documents';

export function storageConfigured(): boolean {
  return Boolean(ENDPOINT && ACCESS_KEY && SECRET_KEY);
}

let client: S3Client | null = null;
function s3(): S3Client {
  if (!storageConfigured()) throw new Error('MinIO is not configured (set MINIO_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY)');
  if (!client) {
    client = new S3Client({
      endpoint: ENDPOINT,
      region: 'us-east-1', // MinIO ignores region but the SDK requires one
      forcePathStyle: true,
      credentials: { accessKeyId: ACCESS_KEY!, secretAccessKey: SECRET_KEY! },
    });
  }
  return client;
}

/** Upload a buffer under `key` (e.g. `iteam_university/pdf/enrollment-certificate/123.pdf`). */
export async function uploadFile(key: string, buffer: Buffer, contentType: string): Promise<void> {
  await s3().send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: buffer, ContentType: contentType }));
}

/** Fetch an object's bytes directly (small files only — prefer getFileUrl for anything a browser downloads). */
export async function downloadFile(key: string): Promise<Buffer> {
  const res = await s3().send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const chunks: Uint8Array[] = [];
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * A time-limited, pre-signed download URL — the bucket itself is private (no
 * anonymous read), so this is the only way anything outside this server ever
 * reads an object. Default 15 minutes: long enough for a browser to act on a
 * generated link, short enough that a leaked URL (a logged request, a shared
 * screenshot) stops working soon after.
 */
export async function getFileUrl(key: string, expiresIn = 900): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn });
}

export async function deleteFile(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}
