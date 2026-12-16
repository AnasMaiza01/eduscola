#!/usr/bin/env node
/**
 * Local reference registry. Binds to 127.0.0.1 only. Signs catalog entries
 * with a key it creates in its data directory. It does not ship plugin code.
 *
 *   node deploy/local/plugin-registry/registry.mjs --port 4799 --data /tmp/eduscola-registry
 */
import { createServer } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : (process.argv[index + 1] ?? fallback);
}

function payload(body) {
  const dependencies = [...body.dependencies].sort().join(',');
  return [
    'eduscola-plugin-package/v1',
    `id=${body.id}`,
    `version=${body.version}`,
    `offlineCompatible=${body.offlineCompatible ? 'true' : 'false'}`,
    `dependencies=${dependencies}`,
    `minPlatformVersion=${body.minPlatformVersion}`,
  ].join('\n');
}

const port = Number(arg('--port', '4799'));
const data = path.resolve(arg('--data', path.join(process.cwd(), '.plugin-registry')));
mkdirSync(data, { recursive: true });
const privatePath = path.join(data, 'registry.private.pem');
const publicPath = path.join(data, 'registry.public.pem');
if (!existsSync(privatePath)) {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(privatePath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(publicPath, pair.publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
}
const privateKey = readFileSync(privatePath, 'utf8');
const publicKey = readFileSync(publicPath, 'utf8');

const catalogPath = path.join(path.dirname(new URL(import.meta.url).pathname), 'catalog.json');
const entries = JSON.parse(readFileSync(catalogPath, 'utf8'));
const packages = entries.map((entry) => {
  const body = {
    contractVersion: 1,
    id: entry.id,
    version: entry.version,
    offlineCompatible: entry.offlineCompatible !== false,
    dependencies: entry.dependencies ?? [],
    minPlatformVersion: entry.minPlatformVersion ?? '0.1.0',
  };
  return { ...body, signature: sign('sha256', Buffer.from(payload(body)), privateKey).toString('base64') };
});

const server = createServer((req, res) => {
  const url = req.url?.split('?')[0];
  if (url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'eduscola-plugin-registry' }));
    return;
  }
  if (url === '/catalog') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ publicKeyPem: publicKey, packages }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: false }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`plugin registry http://127.0.0.1:${port} (public key ${publicPath})`);
});
