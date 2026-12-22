import { test as base, expect, Browser, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ADMIN_EMAIL,
  MANAGER_EMAIL,
  PARENT_EMAIL,
  PASSWORD,
  REPO_ROOT,
  STUDENT_EMAIL,
  SUPER_ADMIN_EMAIL,
  TEACHER_EMAIL,
} from '../utils/env';
import { api, login, Session } from '../utils/api';

/** Where seed.setup.ts drops the seeded ids for the specs. */
export const FIXTURE_FILE = join(REPO_ROOT, 'apps', 'web', 'tests', '.artifacts', process.env.E2E_UI_SHARD ?? '', 'seed.json');

export interface SeedFixture {
  adminUserId: string;
  teacherUserId: string;
  studentUserId: string;
  managerUserId: string;
  parentUserId: string;
  superAdminUserId: string;
  teachers: { id: string; name: string; email: string }[];
  students: { id: string; name: string; email: string }[];
  classes: { id: string; name: string }[];
  courses: { id: string; name: string; code: string }[];
  parent: { id: string; name: string; email: string };
  room: { id: string; name: string; code: string };
  program: { id: string; name: string; code: string };
  applicant: { id: string; firstName: string; lastName: string };
  documentType: { id: string; name: string };
  documentRequest: { id: string };
}

export function readSeed(): SeedFixture {
  return JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as SeedFixture;
}

const sessions = new Map<string, Session>();

/**
 * One sign-in per account and worker. The gateway is asked first whether the session still stands,
 * so a test that signed the account out, suspended it or reset its password costs a new sign-in only.
 */
async function sessionFor(email: string): Promise<Session> {
  const known = sessions.get(email);
  if (known && (await api('/auth/me', { token: known.token }).then(() => true, () => false))) return known;
  const session = await login(email, PASSWORD);
  sessions.set(email, session);
  return session;
}

/**
 * Log in through the API and hand back a browser page that is already
 * authenticated as that role.
 *
 * The SPA restores its session from localStorage in a useState initializer at
 * mount, so the keys must exist BEFORE any app code runs → addInitScript. The
 * gateway also issues an httpOnly session cookie on login; we don't need to
 * transplant it because the SPA authenticates with the Bearer token, and the
 * gateway accepts either (ContextMiddleware is dual-mode).
 */
export async function pageFor(browser: Browser, email: string): Promise<Page> {
  const session = await sessionFor(email);
  const context = await browser.newContext();
  await context.addInitScript(
    ([token, user]) => {
      // Seed the session ONCE per tab. An init script runs on every navigation,
      // so an unconditional write would resurrect the session the app just
      // dropped — logout would look broken. After the first page load the app
      // owns its session, exactly like a real user's.
      if (sessionStorage.getItem('e2e.session-seeded') !== '1') {
        localStorage.setItem('eduscola.token', token as string);
        localStorage.setItem('eduscola.user', user as string);
        sessionStorage.setItem('e2e.session-seeded', '1');
      }
      // Pin English so selectors are stable regardless of a stray lang setting.
      localStorage.setItem('eduscola.lang', 'en');
      // Suppress the "enable two-factor" banner — it shifts the layout.
      sessionStorage.setItem('eduscola.mfaDismiss', '1');
    },
    [session.token, JSON.stringify(session.user)],
  );
  return context.newPage();
}

/**
 * Same idea as `pageFor`, for the Super Admin backoffice (apps/admin) instead
 * of the tenant SPA: a DIFFERENT storage key (`eduscola.admin.token`/
 * `eduscola.admin.email` — see apps/admin/src/api.ts) and no `eduscola.user`
 * blob, since the backoffice decodes its claims from the JWT itself. Logs in
 * through the same gateway `/auth/login` — isSuperAdmin is a claim on an
 * ordinary token, not a different auth flow.
 */
export async function adminAppPageFor(browser: Browser, email: string): Promise<Page> {
  const session = await sessionFor(email);
  const context = await browser.newContext();
  await context.addInitScript(
    ([token, email]) => {
      if (sessionStorage.getItem('e2e.admin-session-seeded') !== '1') {
        localStorage.setItem('eduscola.admin.token', token as string);
        localStorage.setItem('eduscola.admin.email', email as string);
        sessionStorage.setItem('e2e.admin-session-seeded', '1');
      }
    },
    [session.token, email],
  );
  return context.newPage();
}

/**
 * Role-scoped pages. Each gets its own browser context (own storage), so no
 * test can leak a session into another.
 */
export const test = base.extend<{
  adminPage: Page;
  teacherPage: Page;
  studentPage: Page;
  managerPage: Page;
  parentPage: Page;
  superAdminPage: Page;
  seedData: SeedFixture;
}>({
  adminPage: async ({ browser }, use) => {
    const page = await pageFor(browser, ADMIN_EMAIL);
    await use(page);
    await page.context().close();
  },
  teacherPage: async ({ browser }, use) => {
    const page = await pageFor(browser, TEACHER_EMAIL);
    await use(page);
    await page.context().close();
  },
  studentPage: async ({ browser }, use) => {
    const page = await pageFor(browser, STUDENT_EMAIL);
    await use(page);
    await page.context().close();
  },
  managerPage: async ({ browser }, use) => {
    const page = await pageFor(browser, MANAGER_EMAIL);
    await use(page);
    await page.context().close();
  },
  parentPage: async ({ browser }, use) => {
    const page = await pageFor(browser, PARENT_EMAIL);
    await use(page);
    await page.context().close();
  },
  superAdminPage: async ({ browser }, use) => {
    const page = await adminAppPageFor(browser, SUPER_ADMIN_EMAIL);
    await use(page);
    await page.context().close();
  },
  seedData: async ({}, use) => {
    await use(readSeed());
  },
});

export { expect };
