/**
 * Stands in for Cloudflare R2 in the tests: HTTPS in front of a local MinIO.
 * Adds what MinIO does not do: R2's rule that all parts but the last have one size,
 * a count of billable requests, and an outage switch. It is a simulation, not R2.
 *
 *   node r2-proxy.mjs <https-port> <control-port> <minio-port> <key.pem> <cert.pem>
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const [port, controlPort, minio, key, cert] = process.argv.slice(2);
const counts = { classA: 0, classB: 0, free: 0, multipart: 0, byKind: {} };
const parts = new Map(); // uploadId → sizes by part number
let down = false;

function kind(req, url) {
  const q = url.searchParams;
  const object = url.pathname.split('/').filter(Boolean).length > 1;
  if (req.method === 'DELETE' || (req.method === 'POST' && q.has('delete'))) return ['free', 'Delete'];
  if (req.method === 'GET' && !object) return ['classA', 'List'];
  if (req.method === 'GET') return ['classB', 'Get'];
  if (req.method === 'HEAD') return ['classB', 'Head'];
  return ['classA', q.has('partNumber') ? 'UploadPart' : q.has('uploads') ? 'CreateMultipart' : q.has('uploadId') ? 'CompleteMultipart' : 'Put'];
}

https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  if (down) return void req.socket.destroy();
  const url = new URL(req.url, 'https://r2');
  const [cls, name] = kind(req, url);
  counts[cls]++;
  counts.byKind[name] = (counts.byKind[name] ?? 0) + 1;
  const id = url.searchParams.get('uploadId');
  if (name === 'UploadPart') {
    if (!parts.has(id)) parts.set(id, new Map());
    parts.get(id).set(Number(url.searchParams.get('partNumber')), Number(req.headers['content-length']));
  }
  if (name === 'CompleteMultipart') {
    counts.multipart++;
    const sizes = [...(parts.get(id) ?? new Map())].sort(([a], [b]) => a - b).map(([, s]) => s);
    if (new Set(sizes.slice(0, -1)).size > 1) {
      res.writeHead(400, { 'content-type': 'application/xml' });
      return void res.end('<Error><Code>InvalidPart</Code><Message>All non-trailing parts must have the same length.</Message></Error>');
    }
  }
  const up = http.request({ host: '127.0.0.1', port: minio, method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', () => res.destroy());
  req.pipe(up);
}).listen(Number(port), '127.0.0.1');

http.createServer((req, res) => {
  if (req.url === '/down') down = true;
  if (req.url === '/up') down = false;
  if (req.url === '/reset') Object.assign(counts, { classA: 0, classB: 0, free: 0, multipart: 0, byKind: {} });
  res.end(JSON.stringify(counts));
}).listen(Number(controlPort), '127.0.0.1');
