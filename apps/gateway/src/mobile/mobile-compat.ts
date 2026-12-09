import { createHash } from 'crypto';
import { readFileSync, readdirSync, statSync } from 'fs';
import { extname, join, relative, sep } from 'path';

/**
 * The mobile apps (Android and iOS) are clients of this gateway. Each store
 * build is cut against one stamp of the product source. Production rejects a
 * build whose stamp is not the one this process computed, so a deployed update
 * of the web app, the gateway, core, the contracts, or a plugin stops the
 * installed app until a new store build is installed.
 *
 * The User-Agent stays `EduScolaMobile/1.0`. Session binding hashes that
 * string; the stamp travels in `X-App-Compat` instead.
 *
 * `MOBILE_APP_LOCK=0` turns the block off (the emergency brake).
 * `MOBILE_APP_LOCK=1` forces it on. Otherwise it follows `NODE_ENV=production`,
 * which is how the production process is started. Dev stays usable while the
 * web tree is edited.
 *
 * Store links: `config/mobile-app.json`, overridden by `MOBILE_ANDROID_URL`
 * and `MOBILE_IOS_URL` (set the real App Store id there once the listing exists).
 */

export const MOBILE_UA_PREFIX = 'EduScolaMobile/';
export const APP_UPDATE_CODE = 'APP_UPDATE_REQUIRED';

/** Product trees whose bytes the phone must have been built against. */
export const MOBILE_COMPAT_ROOTS = [
  'apps/web/src',
  'apps/gateway/src',
  'apps/core/src',
  'packages/contracts/src',
  'packages/bus/src',
  'plugins',
] as const;

const SKIP_DIR = new Set(['node_modules', 'dist', 'coverage', 'generated', 'build', '.dart_tool']);
const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.json', '.html', '.svg']);

/** This file lives at apps/gateway/src/mobile. */
export const defaultRepoRoot = join(__dirname, '..', '..', '..', '..');

export function headerOne(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : '';
  return typeof value === 'string' ? value : '';
}

export function mobileLockEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.MOBILE_APP_LOCK ?? '').trim().toLowerCase();
  if (flag === '0' || flag === 'false' || flag === 'off') return false;
  if (flag === '1' || flag === 'true' || flag === 'on') return true;
  return env.NODE_ENV === 'production';
}

function skippedFile(name: string): boolean {
  return name.endsWith('.test.ts') || name.endsWith('.e2e.ts') || name.endsWith('.spec.ts');
}

function walk(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const abs = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIR.has(ent.name)) continue;
      walk(abs, out);
      continue;
    }
    if (!ent.isFile()) continue;
    if (!SOURCE_EXT.has(extname(ent.name)) || skippedFile(ent.name)) continue;
    out.push(abs);
  }
}

/**
 * Stable hash of the product source. Missing roots are skipped so a fixture
 * tree can hash one folder. An empty tree hashes to the SHA-256 of no bytes.
 */
export function mobileCodeStamp(repoRoot: string, roots: readonly string[] = MOBILE_COMPAT_ROOTS): string {
  const files: string[] = [];
  for (const rel of roots) walk(join(repoRoot, rel), files);
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const hash = createHash('sha256');
  for (const abs of files) {
    let size = 0;
    try {
      size = statSync(abs).size;
    } catch {
      continue;
    }
    // A multi-megabyte blob under src is not a client contract.
    if (size > 5_000_000) continue;
    const rel = relative(repoRoot, abs).split(sep).join('/');
    hash.update(rel);
    hash.update('\0');
    hash.update(readFileSync(abs));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export interface MobileStoreLinks {
  message: string;
  androidUrl: string;
  iosUrl: string;
}

const DEFAULT_LINKS: MobileStoreLinks = {
  message: 'Une nouvelle version d’EduScola est disponible. Mettez à jour l’application pour continuer.',
  androidUrl: 'https://play.google.com/store/apps/details?id=net.eduscola.eduscola_app',
  iosUrl: 'https://apps.apple.com/search?term=EduScola',
};

export function readMobileStoreLinks(repoRoot: string, env: NodeJS.ProcessEnv = process.env): MobileStoreLinks {
  let file = DEFAULT_LINKS;
  try {
    const parsed = JSON.parse(readFileSync(join(repoRoot, 'config', 'mobile-app.json'), 'utf8')) as Partial<MobileStoreLinks>;
    file = {
      message: typeof parsed.message === 'string' && parsed.message.trim() ? parsed.message.trim() : DEFAULT_LINKS.message,
      androidUrl: typeof parsed.androidUrl === 'string' && parsed.androidUrl.trim() ? parsed.androidUrl.trim() : DEFAULT_LINKS.androidUrl,
      iosUrl: typeof parsed.iosUrl === 'string' && parsed.iosUrl.trim() ? parsed.iosUrl.trim() : DEFAULT_LINKS.iosUrl,
    };
  } catch {
    file = DEFAULT_LINKS;
  }
  const android = env.MOBILE_ANDROID_URL?.trim();
  const ios = env.MOBILE_IOS_URL?.trim();
  const message = env.MOBILE_UPDATE_MESSAGE?.trim();
  return {
    message: message || file.message,
    androidUrl: android || file.androidUrl,
    iosUrl: ios || file.iosUrl,
  };
}

export interface MobileCompatPolicy {
  enforce: boolean;
  stamp: string;
  message: string;
  androidUrl: string;
  iosUrl: string;
}

let cached: MobileCompatPolicy | undefined;

export function resetMobileCompatCache(): void {
  cached = undefined;
}

export function mobileCompatPolicy(env: NodeJS.ProcessEnv = process.env, repoRoot: string = defaultRepoRoot): MobileCompatPolicy {
  if (cached && env === process.env && repoRoot === defaultRepoRoot) return cached;
  const links = readMobileStoreLinks(repoRoot, env);
  const policy: MobileCompatPolicy = {
    enforce: mobileLockEnabled(env),
    stamp: mobileCodeStamp(repoRoot),
    ...links,
  };
  if (env === process.env && repoRoot === defaultRepoRoot) cached = policy;
  return policy;
}

/**
 * True when this request is the phone and it was not built against [stamp].
 * A browser request (no mobile User-Agent, no compat header) is never blocked.
 * A mobile request with no header is an older binary: it is blocked too, so it
 * cannot keep calling the API after the web app has moved on.
 */
export function mobileUpdateRequired(input: {
  enforce: boolean;
  stamp: string;
  userAgent?: string;
  compatHeader?: string;
}): boolean {
  if (!input.enforce) return false;
  const header = (input.compatHeader ?? '').trim();
  const ua = input.userAgent ?? '';
  const mobile = ua.startsWith(MOBILE_UA_PREFIX) || header.length > 0;
  if (!mobile) return false;
  return header !== input.stamp;
}

/** Paths an outdated phone may still call, so it can read the store links. */
const OPEN_PATHS = new Set([
  '/mobile/compatibility',
  '/api/mobile/compatibility',
  '/health',
  '/api/health',
  '/internal/tls-check',
  '/metrics',
]);

export function mobileCompatPathOpen(path: string): boolean {
  const bare = path.split('?')[0];
  const trimmed = bare.length > 1 && bare.endsWith('/') ? bare.slice(0, -1) : bare;
  return OPEN_PATHS.has(trimmed);
}

export function mobileUpdateBody(policy: MobileCompatPolicy): {
  statusCode: 426;
  code: string;
  message: string;
  androidUrl: string;
  iosUrl: string;
} {
  return {
    statusCode: 426,
    code: APP_UPDATE_CODE,
    message: policy.message,
    androidUrl: policy.androidUrl,
    iosUrl: policy.iosUrl,
  };
}
