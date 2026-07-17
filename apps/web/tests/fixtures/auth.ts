import { test as base, expect, Browser, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ADMIN_EMAIL, PASSWORD, REPO_ROOT, STUDENT_EMAIL, TEACHER_EMAIL } from '../utils/env';
import { login, Session } from '../utils/api';

/** Where seed.setup.ts drops the seeded ids for the specs. */
export const FIXTURE_FILE = join(REPO_ROOT, 'apps', 'web', 'tests', '.artifacts', 'seed.json');

export interface SeedFixture {
  adminUserId: string;
  teacherUserId: string;
  studentUserId: string;
  teachers: { id: string; name: string; email: string }[];
  students: { id: string; name: string; email: string }[];
  classes: { id: string; name: string }[];
  courses: { id: string; name: string; code: string }[];
}

export function readSeed(): SeedFixture {
  return JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as SeedFixture;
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
  const session: Session = await login(email, PASSWORD);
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
 * Role-scoped pages. Each gets its own browser context (own storage), so no
 * test can leak a session into another.
 */
export const test = base.extend<{
  adminPage: Page;
  teacherPage: Page;
  studentPage: Page;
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
  seedData: async ({}, use) => {
    await use(readSeed());
  },
});

export { expect };
