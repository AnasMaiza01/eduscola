import { test, expect, adminAppPageFor } from '../fixtures/auth';
import { ADMIN_APP_URL, ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * A normal tenant Admin (isSuperAdmin: false) must never reach the backoffice —
 * client-side gate on login, and server-side defense-in-depth if that gate is
 * bypassed (apps/admin/src/api.ts `acceptIfSuperAdmin` + the gateway's
 * SuperAdminGuard on every /admin/* route).
 */
test.use({ baseURL: ADMIN_APP_URL });

test.describe('backoffice: super-admin guard', () => {
  test('the real login form rejects a non-super-admin tenant Admin', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('This account is not a platform administrator.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    const token = await page.evaluate(() => localStorage.getItem('eduscola.admin.token'));
    expect(token, 'no backoffice session is saved for a non-super-admin').toBeNull();
  });

  test('bypassing the client gate still gets rejected server-side (defense in depth)', async ({ browser }) => {
    // Seed a REAL, valid tenant-Admin token (not flagged super-admin) directly,
    // skipping the login form's own acceptIfSuperAdmin check entirely.
    const page = await adminAppPageFor(browser, ADMIN_EMAIL);

    // The client only checks token PRESENCE (isAuthed()) to render the shell —
    // SuperAdminGuard (apps/gateway/src/auth/super-admin.guard.ts) refuses every
    // /admin/* call with 403 (authenticated, just not a platform owner; 401 is
    // reserved for a missing/invalid token). apps/admin/src/api.ts's request()
    // only auto-clears the session + redirects on 401, NOT 403 — so the forged
    // session stays on /dashboard, but no data ever loads: DashboardPage.tsx
    // renders the 403's message via ErrorNote instead of any real stats.
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/admin/') && r.request().method() === 'GET'),
      page.goto('/dashboard'),
    ]);
    expect(response.status(), 'the server refuses a non-super-admin token with 403, not 200').toBe(403);
    await expect(page.getByText('Super admin access required')).toBeVisible();
    // No platform data ever rendered — the security boundary that matters.
    // Scoped to <main>: the sidebar nav ALSO has a "Tenants" link, which would
    // make an unscoped check pass vacuously regardless of whether the error
    // state actually rendered.
    const main = page.locator('main');
    await expect(main.getByText('Tenants').or(main.getByText('Super admins'))).toHaveCount(0);
    await page.context().close();
  });
});
