/**
 * Stored files (MinIO buckets and directories) → the same R2 bucket, under files/.
 *
 *   files/blobs/<id>        a file, or the list of one school's files. Compressed, then AES-256-GCM. The id is
 *                           an HMAC of the content: stored once, and the provider learns nothing from it.
 *   files/snapshots/<ts>    which lists make up the whole at that moment. Written only when something changed.
 *
 * A change in one school rewrites that school's list only, so a snapshot every few minutes stays
 * small and every one is kept for the whole retention. Whole buckets and directories are read:
 * a new school or plugin is covered without configuration. All keys derive from the pgBackRest
 * passphrase: there is one secret to keep.
 *
 * Documents kept in PostgreSQL (templates, archives, photos, attachments) are not here: they are
 * in the database backup, in the same transaction as the rows that describe them.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { DeleteObjectsCommand, GetObjectCommand, ListBucketsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { expiredManifests, filesAt, manifestsFor, shrunk } from './lib.mjs';

const compress = promisify(zlib.zstdCompress);
const decompress = promisify(zlib.zstdDecompress);
const BLOBS = 'files/blobs/';
const SNAPSHOTS = 'files/snapshots/';
const PARALLEL = 16;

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

async function mapAll(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += PARALLEL) out.push(...(await Promise.all(items.slice(i, i + PARALLEL).map(fn))));
  return out;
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

const read = async (client, bucket, key) => Buffer.from(await (await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToByteArray());

/** Where files live. `name` is also the folder they are restored into. */
export function sources({ dirs, buckets, endpoint, accessKey, secretKey }) {
  const out = dirs.map((dir) => ({
    name: `dir/${path.basename(dir)}`,
    async list() {
      return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
        const file = path.join(e.parentPath, e.name);
        const s = statSync(file);
        return { key: path.relative(dir, file), version: `${s.size}-${s.mtimeMs}`, modifiedAt: s.mtime.toISOString() };
      });
    },
    read: async (key) => readFileSync(path.join(dir, key)),
  }));
  if (buckets.length) {
    const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: accessKey, secretAccessKey: secretKey } });
    for (const bucket of buckets) {
      out.push({
        name: `bucket/${bucket}`,
        list: async () => (await listAll(client, bucket, '')).map((o) => ({ key: o.Key, version: o.ETag, modifiedAt: o.LastModified.toISOString() })),
        read: (key) => read(client, bucket, key),
      });
    }
    out.allBuckets = async () => (await client.send(new ListBucketsCommand({}))).Buckets.map((b) => b.Name);
  }
  if (new Set(out.map((s) => s.name)).size !== out.length) throw new Error('two backed-up directories have the same name');
  return out;
}

export function filesConfigured({ files: f }) {
  return Boolean(f.dirs.length || (f.buckets.length && f.endpoint && f.accessKey && f.secretKey));
}

/** The first folder of a key is the school's code; a file outside any folder belongs to all. */
export const ownerOf = (key) => (key.includes('/') ? key.slice(0, key.indexOf('/')) : '-');
const partName = (source, owner) => `${source}|${owner}`;
const splitPart = (name) => ({ source: name.slice(0, name.lastIndexOf('|')), owner: name.slice(name.lastIndexOf('|') + 1) });

export function fileStore(cfg, env) {
  const pass = env.PGBACKREST_REPO1_CIPHER_PASS;
  const encKey = deriveKey(pass, 'encrypt');
  const idKey = deriveKey(pass, 'identify');
  const ops = { classA: 0, classB: 0, uploadedBytes: 0 };
  const client = new S3Client({
    endpoint: `https://${cfg.endpoint}`,
    region: 'auto',
    forcePathStyle: true,
    maxAttempts: 5,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: env.PGBACKREST_REPO1_S3_KEY, secretAccessKey: env.PGBACKREST_REPO1_S3_KEY_SECRET },
  });
  const identify = (content) => createHmac('sha256', idKey).update(content).digest('hex');
  const put = async (key, content) => {
    const Body = await seal(encKey, content);
    ops.classA++;
    ops.uploadedBytes += Body.length;
    await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body, ContentType: 'application/octet-stream' }));
  };
  const get = async (key) => {
    ops.classB++;
    return open(encKey, await read(client, cfg.bucket, key));
  };
  const readJson = async (key) => JSON.parse((await get(key)).toString());
  const snapshots = async () => (await listAll(client, cfg.bucket, SNAPSHOTS, ops)).map((o) => o.Key).sort();
  const listOf = (blob) => readJson(BLOBS + blob);

  /** The last snapshot with its lists, as `sync` keeps it locally. */
  async function readIndex() {
    const last = (await snapshots()).at(-1);
    if (!last) return null;
    const { parts } = await readJson(last);
    const entries = await mapAll(Object.entries(parts), async ([name, p]) => [name, { blob: p.blob, files: await listOf(p.blob) }]);
    return Object.fromEntries(entries);
  }

  /** `{ 'source|school': files }` as of `time`, for one school or all. */
  async function at(time, tenant) {
    const { before, after } = manifestsFor(await snapshots(), time);
    if (!before && !after) throw new Error('no file snapshot covers that time');
    const [a, b] = await Promise.all([before, after].map((n) => (n ? readJson(n) : null)));
    const names = [...new Set([...Object.keys(a?.parts ?? {}), ...Object.keys(b?.parts ?? {})])].filter((n) => !tenant || splitPart(n).owner === tenant);
    const entries = await mapAll(names, async (name) => {
      const [x, y] = await Promise.all([a, b].map(async (s) => (s?.parts[name] ? { files: await listOf(s.parts[name].blob) } : null)));
      return [name, filesAt(x, y, time)];
    });
    return Object.fromEntries(entries);
  }

  return {
    ops,
    snapshots,

    /** Copy what changed. `index` is what the previous run returned; without it the last snapshot is read back. */
    async sync(index, now = new Date()) {
      const known = index ?? (await readIndex()) ?? {};
      const stored = new Set(Object.values(known).flatMap((p) => p.files.map((f) => f.blob)));
      const store = async (content) => {
        const blob = identify(content);
        if (stored.has(blob)) return { blob, fresh: 0 };
        await put(BLOBS + blob, content);
        stored.add(blob);
        return { blob, fresh: 1 };
      };
      const next = {};
      let uploaded = 0;
      const all = sources(cfg.files);
      // One unreadable source fails the whole run: a snapshot never silently lacks a part.
      for (const source of all) {
        for (const item of await source.list()) {
          const name = partName(source.name, ownerOf(item.key));
          const part = (next[name] ??= { files: [], old: new Map((known[name]?.files ?? []).map((f) => [f.key, f])) });
          const old = part.old.get(item.key);
          if (old?.version === item.version) {
            part.files.push(old);
            continue;
          }
          let content;
          try {
            content = await source.read(item.key);
          } catch (err) {
            if (err.name === 'NoSuchKey' || err.code === 'ENOENT') continue; // deleted since the listing
            throw err;
          }
          const { blob, fresh } = await store(content);
          uploaded += fresh;
          part.files.push({ ...item, size: content.length, blob });
        }
      }
      const parts = {};
      for (const [name, { files }] of Object.entries(next)) {
        files.sort((x, y) => (x.key < y.key ? -1 : 1));
        const text = JSON.stringify(files);
        if (known[name] && JSON.stringify(known[name].files) === text) parts[name] = known[name];
        else parts[name] = { blob: (await store(Buffer.from(text))).blob, files };
      }
      const changed = !index || Object.keys(known).length !== Object.keys(parts).length || Object.entries(parts).some(([n, p]) => p.blob !== known[n]?.blob);
      const count = (p) => Object.values(p).reduce((n, x) => n + x.files.length, 0);
      const [was, is] = [count(known), count(parts)];
      // The snapshot goes last: it never names something that is not stored yet.
      if (changed) {
        const body = { at: now.toISOString(), parts: Object.fromEntries(Object.entries(parts).map(([n, p]) => [n, { blob: p.blob, files: p.files.length }])) };
        await put(`${SNAPSHOTS}${now.toISOString().replace(/:/g, '_')}.enc`, Buffer.from(JSON.stringify(body)));
      }
      const visible = await all.allBuckets?.().catch(() => []); // an account limited to its bucket may not list them
      return {
        index: parts, uploaded, changed, count: is,
        bytes: Object.values(parts).reduce((n, p) => n + p.files.reduce((m, f) => m + f.size, 0), 0),
        shrunk: shrunk(was, is) ? { from: was, to: is, at: now.toISOString() } : null,
        uncovered: (visible ?? []).filter((b) => !cfg.files.buckets.includes(b) && !cfg.files.ignoredBuckets.includes(b)),
      };
    },

    /** Delete what no recovery point needs any more. */
    async prune(oldestNeeded, now = new Date()) {
      const names = await snapshots();
      const drop = oldestNeeded ? expiredManifests(names, oldestNeeded) : [];
      const blobs = await listAll(client, cfg.bucket, BLOBS, ops);
      let dead = [];
      if (drop.length) {
        const kept = names.filter((n) => !drop.includes(n));
        const lists = [...new Set((await mapAll(kept, readJson)).flatMap((s) => Object.values(s.parts).map((p) => p.blob)))];
        const used = new Set(lists);
        for (const files of await mapAll(lists, listOf)) for (const f of files) used.add(f.blob);
        // A day's grace: something uploaded a moment ago may not be in a snapshot yet.
        dead = blobs.filter((o) => !used.has(o.Key.slice(BLOBS.length)) && now - o.LastModified > 86_400_000);
      }
      const keys = [...drop, ...dead.map((o) => o.Key)];
      for (let i = 0; i < keys.length; i += 1000) {
        const res = await client.send(new DeleteObjectsCommand({ Bucket: cfg.bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
        if (res.Errors?.length) throw new Error(`could not delete ${res.Errors.length} expired object(s): ${res.Errors[0].Code}`);
      }
      const gone = new Set(keys);
      return { deleted: keys.length, snapshots: names.length - drop.length, storedBytes: blobs.filter((o) => !gone.has(o.Key)).reduce((s, o) => s + (o.Size ?? 0), 0) };
    },

    /** Everything the newest snapshot names must exist; up to `limit` files are read back in full. */
    async check(limit = 200) {
      const index = await readIndex();
      if (!index) throw new Error('no file snapshot');
      const files = Object.values(index).flatMap((p) => p.files);
      const present = new Set((await listAll(client, cfg.bucket, BLOBS, ops)).map((o) => o.Key.slice(BLOBS.length)));
      const missing = files.filter((f) => !present.has(f.blob));
      if (missing.length) throw new Error(`${missing.length} stored file(s) are missing`);
      const step = Math.max(1, Math.ceil(files.length / limit));
      const start = Math.floor(Math.random() * step); // another sample every week
      const sample = files.filter((_, i) => i % step === start);
      await mapAll(sample, async (f) => {
        if (identify(await get(BLOBS + f.blob)) !== f.blob) throw new Error('a stored file does not match its identifier');
      });
      return { total: files.length, checked: sample.length };
    },

    async list({ time, tenant } = {}) {
      return Object.entries(await at(time, tenant)).flatMap(([name, files]) => files.map((f) => ({ source: splitPart(name).source, key: f.key, size: f.size, modifiedAt: f.modifiedAt })));
    },

    /** The distinct contents one file had, oldest first; `time` restores each. */
    async versions(key) {
      const out = [];
      const seen = new Set();
      for (const s of await mapAll(await snapshots(), readJson)) {
        for (const [name, p] of Object.entries(s.parts)) {
          if (splitPart(name).owner !== ownerOf(key) || seen.has(p.blob)) continue;
          seen.add(p.blob);
          const f = (await listOf(p.blob)).find((x) => x.key === key);
          if (f && !out.some((v) => v.blob === f.blob && v.source === splitPart(name).source)) out.push({ source: splitPart(name).source, time: s.at, modifiedAt: f.modifiedAt, size: f.size, blob: f.blob });
        }
      }
      return out.map(({ blob: _blob, ...v }) => v);
    },

    /** Write the files as they were at `time` (default: now) into `dir/<source>/`: all, one school's, or one. */
    async restore(dir, { time, tenant, file } = {}) {
      const chosen = Object.entries(await at(time, tenant ?? (file ? ownerOf(file) : undefined)))
        .flatMap(([name, files]) => files.filter((f) => !file || f.key === file).map((f) => ({ ...f, source: splitPart(name).source })));
      if ((tenant || file) && !chosen.length) throw new Error(`nothing stored for ${file ?? tenant} at that time`);
      await mapAll(chosen, async (f) => {
        const root = path.resolve(dir, f.source);
        const target = path.resolve(root, f.key);
        if (!target.startsWith(root + path.sep)) throw new Error(`unsafe file name: ${f.key}`);
        const body = await get(BLOBS + f.blob);
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o750 });
        writeFileSync(target, body, { mode: 0o640 });
      });
      return { restored: chosen.length };
    },
  };
}
