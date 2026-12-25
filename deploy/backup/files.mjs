/**
 * Uploaded and generated files (MinIO bucket or a directory) → the same R2 bucket, under files/.
 *
 *   files/blobs/<id>       one file, compressed then AES-256-GCM. Written once; the id is an HMAC of
 *                          the content, so a file is stored once and the provider learns nothing from it.
 *   files/manifests/<ts>   the list of files at that moment, encrypted the same way. Written on change only.
 *
 * Every key derives from the pgBackRest passphrase: there is one secret to keep.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { expiredManifests, filesAt, manifestsFor } from './lib.mjs';

const compress = promisify(zlib.zstdCompress);
const decompress = promisify(zlib.zstdDecompress);
const BLOBS = 'files/blobs/';
const MANIFESTS = 'files/manifests/';

const deriveKey = (pass, use) => Buffer.from(hkdfSync('sha256', pass, 'eduscola-files-v1', use, 32));

export async function seal(key, plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(await compress(plain)), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export async function open(key, sealed) {
  if (sealed[0] !== 1) throw new Error('unknown file format');
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13));
  d.setAuthTag(sealed.subarray(13, 29));
  return decompress(Buffer.concat([d.update(sealed.subarray(29)), d.final()])); // final() throws on any altered byte
}

async function listAll(client, bucket, prefix, ops) {
  const out = [];
  let token;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    if (ops) ops.classA++;
    out.push(...(page.Contents ?? []));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out;
}

const read = async (client, bucket, key) => {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return { body: Buffer.from(await res.Body.transformToByteArray()), contentType: res.ContentType };
};

function source({ dir, endpoint, bucket, accessKey, secretKey }) {
  if (dir) {
    return {
      async list() {
        return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
          const file = path.join(e.parentPath, e.name);
          const s = statSync(file);
          return { key: path.relative(dir, file), version: `${s.size}-${s.mtimeMs}`, modifiedAt: s.mtime.toISOString() };
        });
      },
      read: async (key) => ({ body: readFileSync(path.join(dir, key)) }),
    };
  }
  const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: accessKey, secretAccessKey: secretKey } });
  return {
    async list() {
      return (await listAll(client, bucket, '')).map((o) => ({ key: o.Key, version: o.ETag, modifiedAt: o.LastModified.toISOString() }));
    },
    read: (key) => read(client, bucket, key),
  };
}

export function filesConfigured(cfg) {
  const f = cfg.files;
  return Boolean(f.dir || (f.endpoint && f.bucket && f.accessKey && f.secretKey));
}

export function fileStore(cfg, env) {
  const pass = env.PGBACKREST_REPO1_CIPHER_PASS;
  const encKey = deriveKey(pass, 'encrypt');
  const idKey = deriveKey(pass, 'identify');
  const ops = { classA: 0, classB: 0 };
  const client = new S3Client({
    endpoint: `https://${cfg.endpoint}`,
    region: 'auto',
    forcePathStyle: true,
    maxAttempts: 5,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: env.PGBACKREST_REPO1_S3_KEY, secretAccessKey: env.PGBACKREST_REPO1_S3_KEY_SECRET },
  });
  const put = async (key, body) => {
    ops.classA++;
    await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: body, ContentType: 'application/octet-stream' }));
  };
  const get = async (key) => {
    ops.classB++;
    return open(encKey, (await read(client, cfg.bucket, key)).body);
  };
  const manifests = async () => (await listAll(client, cfg.bucket, MANIFESTS, ops)).map((o) => o.Key).sort();
  const manifest = async (name) => (name ? JSON.parse((await get(name)).toString()) : null);

  return {
    ops,
    manifests,

    /** Copy what changed. `index` is what the previous run returned; without it the last manifest is read back. */
    async sync(index, now = new Date()) {
      const src = source(cfg.files);
      const known = new Map((index ?? (await manifest((await manifests()).at(-1)))?.files ?? []).map((f) => [f.key, f]));
      const stored = new Set([...known.values()].map((f) => f.blob));
      const files = [];
      let uploaded = 0;
      let changed = !index;
      for (const item of await src.list()) {
        const old = known.get(item.key);
        if (old && old.version === item.version) {
          files.push(old);
          continue;
        }
        let content;
        try {
          content = await src.read(item.key);
        } catch (err) {
          if (['NoSuchKey', 'ENOENT'].includes(err.name) || err.code === 'ENOENT') continue; // deleted since the listing
          throw err;
        }
        const blob = createHmac('sha256', idKey).update(content.body).digest('hex');
        if (!stored.has(blob)) {
          await put(BLOBS + blob, await seal(encKey, content.body));
          stored.add(blob);
          uploaded++;
        }
        files.push({ ...item, size: content.body.length, contentType: content.contentType, blob });
        changed = true;
      }
      if (files.length !== known.size) changed = true;
      // The manifest goes last: it never names a file that is not stored yet.
      if (changed) await put(`${MANIFESTS}${now.toISOString().replace(/:/g, '_')}.enc`, await seal(encKey, Buffer.from(JSON.stringify({ at: now.toISOString(), files }))));
      return { files, uploaded, changed };
    },

    /** Delete what no recovery point needs any more. Returns the bytes left. */
    async prune(oldestNeeded, now = new Date()) {
      const names = await manifests();
      const drop = oldestNeeded ? expiredManifests(names, oldestNeeded, now) : [];
      const used = new Set();
      const kept = names.filter((n) => !drop.includes(n));
      for (let i = 0; i < kept.length; i += 16) {
        for (const m of await Promise.all(kept.slice(i, i + 16).map(manifest))) for (const f of m.files) used.add(f.blob);
      }
      const blobs = await listAll(client, cfg.bucket, BLOBS, ops);
      // A day's grace: a blob uploaded a moment ago may not be in a manifest yet.
      const dead = drop.length ? blobs.filter((o) => !used.has(o.Key.slice(BLOBS.length)) && now - o.LastModified > 86_400_000) : [];
      const keys = [...drop, ...dead.map((o) => o.Key)];
      for (let i = 0; i < keys.length; i += 1000) {
        await client.send(new DeleteObjectsCommand({ Bucket: cfg.bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
      }
      const gone = new Set(keys);
      return { deleted: keys.length, bytes: blobs.filter((o) => !gone.has(o.Key)).reduce((s, o) => s + (o.Size ?? 0), 0) };
    },

    /** Read back up to `limit` files of the newest manifest; throws on a missing or altered one. */
    async check(limit = 50) {
      const last = await manifest((await manifests()).at(-1));
      if (!last) throw new Error('no file manifest');
      const present = new Set((await listAll(client, cfg.bucket, BLOBS, ops)).map((o) => o.Key.slice(BLOBS.length)));
      const missing = last.files.filter((f) => !present.has(f.blob));
      if (missing.length) throw new Error(`${missing.length} stored file(s) are missing`);
      const step = Math.max(1, Math.floor(last.files.length / limit));
      let checked = 0;
      for (let i = 0; i < last.files.length && checked < limit; i += step, checked++) {
        const f = last.files[i];
        const body = await get(BLOBS + f.blob);
        if (createHmac('sha256', idKey).update(body).digest('hex') !== f.blob) throw new Error('a stored file does not match its identifier');
      }
      return { at: last.at, total: last.files.length, checked };
    },

    /** Write the files as they were at `time` (default: latest) into an empty directory. */
    async restore(dir, time) {
      const { before, after } = manifestsFor(await manifests(), time);
      if (!before && !after) throw new Error('no file manifest covers that time');
      const files = filesAt(await manifest(before), await manifest(after), time);
      for (const f of files) {
        const target = path.resolve(dir, f.key);
        if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`unsafe file name: ${f.key}`);
        const body = await get(BLOBS + f.blob);
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o750 });
        writeFileSync(target, body, { mode: 0o640 });
      }
      return { restored: files.length, from: after ?? before };
    },
  };
}
