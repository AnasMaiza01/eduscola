#!/usr/bin/env node
/**
 * Compile the backend to JavaScript and rewrite @eduscola imports to relative
 * files under dist/. The result runs with `node dist/apps/server/src/dev.js`.
 * ts-node is not used. Customer data is not copied.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const compile = spawnSync('npx', ['tsc', '-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' });
if (compile.status !== 0) process.exit(compile.status ?? 1);

const packageDir = new Map();
const scope = path.join(root, 'node_modules', '@eduscola');
for (const name of readdirSync(scope)) {
  const link = path.join(scope, name);
  if (!existsSync(link)) continue;
  packageDir.set(name, realpathSync(link));
}

function compiledFile(spec) {
  const match = spec.match(/^@eduscola\/([^/]+)(?:\/(.*))?$/);
  if (!match) return null;
  const dir = packageDir.get(match[1]);
  if (!dir) return null;
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const main = typeof pkg.main === 'string' ? pkg.main : 'src/index.ts';
  const mainDir = path.dirname(main);
  const rel = match[2] ? path.join(mainDir, match[2]) : main.replace(/\.ts$/, '');
  const source = path.join(dir, rel);
  const fromRoot = path.relative(root, source).replace(/\.ts$/, '');
  return path.join(dist, `${fromRoot}.js`);
}

function rewrite(file) {
  const source = readFileSync(file, 'utf8');
  const next = source.replace(/require\((["'])(@eduscola\/[^"']+)\1\)/g, (full, quote, spec) => {
    const target = compiledFile(spec);
    if (!target || !existsSync(target)) {
      console.error(`standalone build: cannot resolve ${spec} from ${path.relative(root, file)}`);
      process.exit(1);
    }
    let rel = path.relative(path.dirname(file), target).replace(/\\/g, '/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    rel = rel.replace(/\.js$/, '');
    return `require(${quote}${rel}${quote})`;
  });
  if (next !== source) writeFileSync(file, next);
}

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry.endsWith('.js')) rewrite(full);
  }
}

walk(dist);

for (const file of ['tenant-defaults.yml', 'tenant-overrides.yml']) {
  const from = path.join(root, 'config', file);
  if (existsSync(from)) cpSync(from, path.join(dist, 'config', file));
}

const entry = path.join(dist, 'apps/server/src/dev.js');
if (!existsSync(entry)) {
  console.error('standalone build: dist/apps/server/src/dev.js is missing');
  process.exit(1);
}
console.log(`standalone backend: ${path.relative(root, entry)}`);
