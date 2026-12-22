#!/usr/bin/env node
/** Serve a built single-page app for the browser tests: `serve-spa.mjs <built app (web-build.mjs)> <port> <gatewayUrl>`. */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { GATEWAY_PLACEHOLDER } from './web-build.mjs';

const [dist, port, gateway] = [resolve(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.txt': 'text/plain', '.xml': 'application/xml', '.mjs': 'text/javascript',
};
const cache = new Map();
function load(file) {
  if (!cache.has(file)) {
    const text = /\.(html|js)$/.test(file);
    cache.set(file, text ? readFileSync(file, 'utf8').replaceAll(GATEWAY_PLACEHOLDER, gateway) : readFileSync(file));
  }
  return cache.get(file);
}
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(dist, path);
  const inside = file === dist || file.startsWith(dist + sep);
  if (!inside || !existsSync(file) || !statSync(file).isFile()) {
    // A missing asset is a 404; any other path is a route of the app.
    if (extname(path)) return void res.writeHead(404).end();
    file = join(dist, 'index.html');
  }
  const immutable = path.startsWith('/assets/');
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': immutable ? 'max-age=31536000, immutable' : 'no-cache' });
  res.end(load(file));
}).listen(port, '127.0.0.1');
