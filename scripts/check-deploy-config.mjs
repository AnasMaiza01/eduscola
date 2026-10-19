#!/usr/bin/env node
/**
 * check-deploy-config.mjs — deploy preflight for the production domain settings.
 *
 *   node scripts/check-deploy-config.mjs --pm2-config /root/eduscola2-prod.config.cjs \
 *        --app eduscola2-prod --base-domain eduscola.net [--print tenant-subdomains]
 *
 * WHERE THE PRODUCTION VALUES COME FROM (the source of truth this checks):
 *
 *   1. The PM2 ecosystem file (`--pm2-config`) declares them for the app. It is
 *      the authoritative, versioned-by-hand intent.
 *   2. The RUNNING pm2 process holds what prod actually uses. `deploy.sh` restarts
 *      with `pm2 restart <app> --update-env`, which does NOT re-read the ecosystem
 *      file: it keeps the process's saved env and merges the deploy shell's
 *      `process.env` over it. So after the restart the effective value is
 *        deploy-shell export  ??  running process  ??  ecosystem file (first start)
 *   3. `.env` is NOT a source for production. It is the dev stack's file (dev runs
 *      on loopback with an empty PUBLIC_DOMAIN on purpose); prod reads it through
 *      dotenv only for variables PM2 did not set, and PM2 sets both of these. An
 *      empty `.env` PUBLIC_DOMAIN is therefore not a conflict — comparing prod's
 *      PM2 value against it is what produced the old false "mismatch" warning.
 *
 * FAILS (exit 1) on a genuine conflict:
 *   - the effective PUBLIC_DOMAIN is empty or is not --base-domain (the SPA build
 *     bakes --base-domain into VITE_PUBLIC_DOMAIN; the two must agree or tenant
 *     resolution and the post-login redirect break);
 *   - the effective TENANT_SUBDOMAINS is not 'true'/'false';
 *   - the running process disagrees with the ecosystem file and the deploy shell
 *     is not overriding it: an edit to the file that was never applied — the
 *     restart would silently keep the old value.
 * WARNS (exit 0) when the deploy shell overrides the file: legitimate (deploy.sh
 *   documents TENANT_SUBDOMAINS=false for a no-subdomain build) but the file then
 *   no longer describes prod.
 *
 * `--print tenant-subdomains` prints only the effective flag on stdout (diagnostics
 * go to stderr), so deploy.sh bakes the SPA's VITE_TENANT_SUBDOMAINS from the same
 * value the server will run with instead of a separate hard-coded default.
 *
 * Reads only these two keys and prints only these two keys — never the rest of the
 * env (it holds secrets). Read-only: never edits a file or touches pm2.
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEYS = ['PUBLIC_DOMAIN', 'TENANT_SUBDOMAINS'];

const clean = (v) => (v === undefined || v === null ? undefined : String(v).trim());
const normDomain = (v) => (v ?? '').toLowerCase().replace(/^\.+|\.+$/g, '');

/**
 * Pure decision — exported for scripts/check-deploy-config.test.mjs.
 * @param {{ config: Record<string,string|undefined>|null, running: Record<string,string|undefined>|null,
 *           shell: Record<string,string|undefined>, baseDomain: string }} input
 */
export function evaluate({ config, running, shell, baseDomain }) {
  const errors = [];
  const warnings = [];
  const effective = {};
  const source = {};
  if (!config) errors.push('the PM2 ecosystem file was not found or declares no env for this app');
  for (const key of KEYS) {
    const fromShell = clean(shell[key]);
    const fromRunning = running ? clean(running[key]) : undefined;
    const fromConfig = config ? clean(config[key]) : undefined;
    if (fromShell !== undefined) {
      effective[key] = fromShell; source[key] = 'deploy shell export (pm2 --update-env)';
      if (fromConfig !== undefined && fromShell !== fromConfig) {
        warnings.push(`${key}: the deploy shell exports '${fromShell}', overriding the PM2 file's '${fromConfig}' — the file no longer describes prod`);
      }
    } else if (running) {
      effective[key] = fromRunning; source[key] = 'running pm2 process';
      if (fromConfig !== fromRunning) {
        errors.push(
          `${key}: the PM2 file says '${fromConfig ?? '(unset)'}' but the running process has '${fromRunning ?? '(unset)'}'. ` +
            `'pm2 restart --update-env' does not re-read the file, so this deploy would keep '${fromRunning ?? '(unset)'}'. ` +
            'Apply the file deliberately first (see DEPLOYMENT.md, "Production configuration").',
        );
      }
    } else {
      effective[key] = fromConfig; source[key] = 'PM2 ecosystem file (process not started yet)';
    }
  }
  const domain = normDomain(effective.PUBLIC_DOMAIN);
  if (!domain) {
    errors.push('PUBLIC_DOMAIN is empty for the production process — set it in the PM2 ecosystem file (.env is the dev stack\'s and is not consulted)');
  } else if (domain !== normDomain(baseDomain)) {
    errors.push(`PUBLIC_DOMAIN is '${domain}' but this deploy builds the SPA for '${normDomain(baseDomain)}' (VITE_PUBLIC_DOMAIN) — they must match`);
  }
  if (effective.TENANT_SUBDOMAINS !== 'true' && effective.TENANT_SUBDOMAINS !== 'false') {
    errors.push(`TENANT_SUBDOMAINS must be 'true' or 'false', got '${effective.TENANT_SUBDOMAINS ?? '(unset)'}'`);
  }
  return { ok: errors.length === 0, errors, warnings, effective, source };
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function readConfigEnv(path, app) {
  if (!path || !existsSync(path)) return null;
  const require = createRequire(import.meta.url);
  const mod = require(resolve(path));
  const entry = (mod.apps ?? []).find((a) => a.name === app);
  if (!entry || !entry.env) return null;
  return Object.fromEntries(KEYS.map((k) => [k, entry.env[k]]));
}

function readRunningEnv(app) {
  try {
    const list = JSON.parse(execFileSync('pm2', ['jlist'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    const proc = list.find((p) => p.name === app);
    if (!proc) return null;
    return Object.fromEntries(KEYS.map((k) => [k, proc.pm2_env?.[k] ?? proc.pm2_env?.env?.[k]]));
  } catch {
    return null; // pm2 unavailable: treat as "not started", the file decides
  }
}

function main() {
  const app = arg('app');
  const baseDomain = arg('base-domain');
  const pm2Config = arg('pm2-config');
  if (!app || !baseDomain || !pm2Config) {
    console.error('usage: check-deploy-config.mjs --pm2-config <file> --app <name> --base-domain <domain> [--print tenant-subdomains]');
    process.exit(2);
  }
  const result = evaluate({
    config: readConfigEnv(pm2Config, app),
    running: readRunningEnv(app),
    shell: Object.fromEntries(KEYS.map((k) => [k, process.env[k]])),
    baseDomain,
  });
  const log = (s) => console.error(s);
  for (const key of KEYS) log(`   ${key}=${result.effective[key] ?? '(unset)'}   ← ${result.source[key]}`);
  for (const w of result.warnings) log(`   ! ${w}`);
  for (const e of result.errors) log(`❌ ${e}`);
  if (!result.ok) process.exit(1);
  if (arg('print') === 'tenant-subdomains') process.stdout.write(`${result.effective.TENANT_SUBDOMAINS}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
