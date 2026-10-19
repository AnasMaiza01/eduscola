#!/usr/bin/env node
/**
 * check-node-runtime.mjs — deploy preflight for the Node.js runtime.
 *
 *   node scripts/check-node-runtime.mjs [--app eduscola2-prod]
 *
 * Checks TWO runtimes, because a deploy uses both:
 *   - the node running this script = the one deploy.sh uses for `npm install`,
 *     `prisma generate` and the builds (native modules such as argon2 are compiled
 *     for ITS ABI);
 *   - the node the pm2 app runs under (`pm2 jlist` → node_version), which loads them.
 *
 * FAILS (exit 1) when either is outside package.json `engines.node`, or when the two
 * majors differ (modules built for one ABI, run by another). The supported range is
 * the one the dependency tree really needs (`@prisma/streams-local`, pulled in by
 * `prisma` → `@prisma/dev`, declares node >=22; Prisma 7.8 itself ^20.19 || ^22.12
 * || >=24) and `.nvmrc` names the target (24 LTS) — see DEPLOYMENT.md "Node.js".
 *
 * ALLOW_UNSUPPORTED_NODE=1 turns the out-of-range failure into a loud warning for an
 * operator who deliberately deploys on the old runtime while the server upgrade is
 * pending. It never relaxes the ABI-mismatch check, and never goes below Prisma's own
 * floor (20.19), under which `prisma generate` / the client do not run at all.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRISMA_FLOOR = '^20.19.0 || ^22.12.0 || >=24.0.0';

/** Parse "20.19.6" / "v20.19" / "24" into [major, minor, patch]. */
export function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v).trim());
  if (!m) throw new Error(`not a version: ${v}`);
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Minimal range check for the forms package.json uses here: `^X.Y.Z`, `>=X.Y.Z`, joined by `||`. */
export function satisfies(version, range) {
  const v = parseVersion(version);
  return range.split('||').some((part) => {
    const p = part.trim();
    if (p.startsWith('^')) {
      const base = parseVersion(p.slice(1));
      return v[0] === base[0] && cmp(v, base) >= 0;
    }
    if (p.startsWith('>=')) return cmp(v, parseVersion(p.slice(2))) >= 0;
    throw new Error(`unsupported range syntax: '${p}'`);
  });
}

/** Pure decision — exported for scripts/check-node-runtime.test.mjs. */
export function evaluate({ engines, target, deployNode, appNode, allowUnsupported }) {
  const errors = [];
  const warnings = [];
  let abiMismatch = false;
  for (const [label, version] of [['deploy shell', deployNode], ['pm2 app', appNode]]) {
    if (!version) continue;
    if (satisfies(version, engines)) {
      if (parseVersion(version)[0] < parseVersion(target)[0]) {
        warnings.push(`${label} runs Node ${version}; the target is Node ${target} (.nvmrc)`);
      }
      continue;
    }
    const msg = `${label} runs Node ${version}, outside the supported range '${engines}' (package.json engines.node; target Node ${target}, .nvmrc)`;
    if (allowUnsupported && satisfies(version, PRISMA_FLOOR)) warnings.push(`${msg} — continuing because ALLOW_UNSUPPORTED_NODE=1`);
    else errors.push(msg);
  }
  if (deployNode && appNode && parseVersion(deployNode)[0] !== parseVersion(appNode)[0]) {
    abiMismatch = true;
    errors.push(
      `deploy shell Node ${deployNode} and pm2 app Node ${appNode} are different majors: native modules (argon2) built by this deploy would not load in the app`,
    );
  }
  return { ok: errors.length === 0, errors, warnings, abiMismatch };
}

function appNodeVersion(app) {
  try {
    const list = JSON.parse(execFileSync('pm2', ['jlist'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    return list.find((p) => p.name === app)?.pm2_env?.node_version ?? null;
  } catch {
    return null;
  }
}

function main() {
  const i = process.argv.indexOf('--app');
  const app = i > 0 ? process.argv[i + 1] : null;
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const engines = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).engines?.node;
  const target = readFileSync(resolve(root, '.nvmrc'), 'utf8').trim();
  if (!engines) {
    console.error('❌ package.json has no engines.node'); process.exit(1);
  }
  const deployNode = process.versions.node;
  const appNode = app ? appNodeVersion(app) : null;
  const result = evaluate({ engines, target, deployNode, appNode, allowUnsupported: process.env.ALLOW_UNSUPPORTED_NODE === '1' });
  console.log(`   node (deploy) ${deployNode}${app ? ` · node (${app}) ${appNode ?? 'not running'}` : ''} · supported '${engines}' · target ${target}`);
  for (const w of result.warnings) console.log(`   ! ${w}`);
  for (const e of result.errors) console.log(`❌ ${e}`);
  if (!result.ok) {
    console.log(`   Install Node ${target} LTS for BOTH the deploy shell and the pm2 app (DEPLOYMENT.md "Node.js" has the exact steps).`);
    if (!result.abiMismatch) console.log('   To deploy deliberately on the current runtime meanwhile: ALLOW_UNSUPPORTED_NODE=1 ./deploy.sh');
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
