/**
 * feedback-env.mjs — where the feedback lives, shared by every feedback script.
 *
 * Feedback arrives on BOTH stacks (dev 4010 / DB eduscola2, prod 4020 / DB
 * eduscola2_prod), and each stack has its own tenant set, so a hardcoded tenant
 * list or a single default gateway silently hides reports (lerno_academy exists
 * on prod only, and was in no list). This module resolves, per environment:
 *
 *   gatewayUrl   dev: 127.0.0.1:$GATEWAY_PORT from .env      prod: :4020 (the pm2 process' PORT)
 *   authSecret   dev: .env AUTH_SECRET                       prod: the pm2 env of `eduscola2-prod`
 *                (.env.production's is stale — never read it)
 *   databaseUrl  dev: .env DATABASE_URL                      prod: the pm2 env of `eduscola2-prod`
 *
 * and discovers the tenants of an environment from ITS control plane, so a tenant
 * created tomorrow is scanned with no config change.
 *
 * CLI (used by the bash scripts):
 *   node scripts/lib/feedback-env.mjs shell <dev|prod>     # GATEWAY_URL=… AUTH_SECRET=… lines, for `eval`
 *   node scripts/lib/feedback-env.mjs tenants <dev|prod>   # one active tenant id per line
 *   node scripts/lib/feedback-env.mjs envs                 # the environments, in scan order
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(ROOT, 'package.json'));

/** Scan order: prod first — real users report there. */
export const ENVIRONMENTS = ['prod', 'dev'];

const PM2_NAME = { prod: 'eduscola2-prod', dev: 'eduscola2-backend' };
const DEFAULT_PORT = { prod: '4020', dev: '4010' };

function dotenv(key) {
  try {
    const m = readFileSync(path.join(ROOT, '.env'), 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : undefined;
  } catch {
    return undefined;
  }
}

/** The pm2 process' environment, or {} when pm2/the process is unavailable. Looked up by NAME — pm2 ids drift. */
function pm2Env(name) {
  try {
    const list = JSON.parse(execSync('pm2 jlist', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    const proc = list.find((p) => p.name === name);
    if (!proc) return {};
    const env = { ...proc.pm2_env };
    // `pm2 jlist` carries DATABASE_URL/PORT but not always the secret under every pm2 version; `pm2 env` does.
    if (!env.AUTH_SECRET) {
      const out = execSync(`pm2 env ${proc.pm_id}`, { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString().replace(/\x1b\[[0-9;]*m/g, ''); // pm2 colours its output — the codes would corrupt the secret
      const m = out.match(/^AUTH_SECRET:\s*(.+)$/m);
      if (m) env.AUTH_SECRET = m[1].trim();
    }
    return env;
  } catch {
    return {};
  }
}

/**
 * Resolve one environment. Deliberately blind to a caller's exported GATEWAY_URL / AUTH_SECRET / DATABASE_URL:
 * with two environments one exported value would point both at the same stack. Callers that want a
 * manual override handle it themselves and skip this.
 */
export function resolveEnv(name) {
  if (!ENVIRONMENTS.includes(name)) throw new Error(`unknown environment "${name}" (expected ${ENVIRONMENTS.join(' | ')})`);
  const pm2 = pm2Env(PM2_NAME[name]);
  const port = name === 'dev' ? (dotenv('GATEWAY_PORT') ?? DEFAULT_PORT.dev) : (pm2.PORT ?? DEFAULT_PORT.prod);
  return {
    name,
    gatewayUrl: `http://localhost:${port}`,
    authSecret: name === 'dev' ? dotenv('AUTH_SECRET') : pm2.AUTH_SECRET,
    databaseUrl: name === 'dev' ? dotenv('DATABASE_URL') : pm2.DATABASE_URL,
  };
}

/**
 * Active tenants of an environment, read from its control plane. Returns null when the database
 * can't be reached, so the caller can fall back rather than scan NOTHING (which would swallow every report).
 */
export async function discoverTenants(env) {
  if (!env.databaseUrl) return null;
  const { Client } = require('pg');
  const client = new Client({ connectionString: env.databaseUrl, connectionTimeoutMillis: 4000 });
  try {
    await client.connect();
    const res = await client.query("SELECT id FROM control_plane.tenants WHERE status = 'active' ORDER BY id");
    return res.rows.map((r) => String(r.id));
  } catch {
    return null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, name] = process.argv.slice(2);
  if (cmd === 'envs') {
    console.log(ENVIRONMENTS.join('\n'));
  } else if (cmd === 'shell' || cmd === 'tenants') {
    const env = resolveEnv(name);
    if (cmd === 'tenants') {
      const tenants = await discoverTenants(env);
      if (!tenants) { console.error(`cannot read ${name} tenants (database unreachable)`); process.exit(2); }
      console.log(tenants.join('\n'));
    } else {
      if (!env.authSecret) { console.error(`AUTH_SECRET for ${name} not found (env, pm2, .env)`); process.exit(2); }
      // Single-quoted so the secret survives `eval` untouched.
      const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
      console.log(`GATEWAY_URL=${q(env.gatewayUrl)}\nAUTH_SECRET=${q(env.authSecret)}`);
    }
  } else {
    console.error('usage: feedback-env.mjs <shell|tenants> <dev|prod> | envs');
    process.exit(1);
  }
}
