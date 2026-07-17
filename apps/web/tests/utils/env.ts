import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';

/**
 * Shared configuration for the Playwright UI suite.
 *
 * `.env.test` at the repo root is the single source of truth; it is parsed here
 * (no dotenv dependency — same trivial format the platform's own loadDotenv
 * reads) and handed to the test stack's webServer processes by
 * playwright.config.ts. Nothing here ever reads the real `.env`.
 */

/**
 * Repo root = the nearest ancestor of the cwd holding playwright.config.ts.
 * Resolved by walking up rather than from `__dirname`/`import.meta`, because
 * these files are loaded as CJS from the root config but as ESM from the specs
 * (apps/web is `"type": "module"`), and neither idiom works in both.
 */
function findRepoRoot(start = process.cwd()): string {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'playwright.config.ts'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start; // fall back to the cwd
    dir = parent;
  }
}

export const REPO_ROOT = findRepoRoot();

export function loadEnvFile(file = join(REPO_ROOT, '.env.test')): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const file = loadEnvFile();
/** `.env.test` value, overridable by a real environment variable. */
function v(key: string, fallback: string): string {
  return process.env[key] ?? file[key] ?? fallback;
}

export const GATEWAY_PORT = Number(v('E2E_UI_GATEWAY_PORT', '4310'));
export const WEB_PORT = Number(v('E2E_UI_WEB_PORT', '5280'));
export const GRAPH_MOCK_PORT = Number(v('E2E_UI_GRAPH_MOCK_PORT', '4311'));

export const GATEWAY_URL = `http://localhost:${GATEWAY_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const GRAPH_MOCK_URL = `http://localhost:${GRAPH_MOCK_PORT}`;

export const DATABASE_URL = v(
  'DATABASE_URL',
  'postgres://eduscola2_user:eduscola2_pass@localhost:5432/eduscola2_e2e_ui',
);

/** The dedicated tenant every UI test runs against. NEVER a real tenant. */
export const TENANT = v('E2E_UI_TENANT', 'e2e_ui_tenant');
export const ADMIN_EMAIL = v('E2E_UI_ADMIN_EMAIL', 'admin@e2e.com');
export const TEACHER_EMAIL = v('E2E_UI_TEACHER_EMAIL', 'teacher@e2e.com');
export const STUDENT_EMAIL = v('E2E_UI_STUDENT_EMAIL', 'student@e2e.com');
export const PASSWORD = v('E2E_UI_PASSWORD', 'e2e-ui-password-123');

/** Guard: the seed refuses to wipe anything that is not the test tenant. */
export const PROTECTED_TENANTS = ['acme', 'globex'];

/** Env handed to the backend under test (see playwright.config.ts). */
export function backendEnv(): Record<string, string> {
  return {
    ...file,
    DATABASE_URL,
    GATEWAY_PORT: String(GATEWAY_PORT),
    WEB_ORIGIN: WEB_URL,
    // Point the Teams integration at the local mock Graph — no Azure AD, ever.
    TEAMS_TOKEN_URL: `${GRAPH_MOCK_URL}/token`,
    TEAMS_GRAPH_URL: `${GRAPH_MOCK_URL}/v1.0`,
  };
}
