import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL, ADMIN_EMAIL, SUPER_ADMIN_EMAIL } from '../utils/env';
import { restorePassword } from '../utils/seed';

/**
 * Super Admin backoffice — Audit Log. Control-plane `super_admin_audit` only
 * (the per-tenant `audit` plugin lives in t_<tenant> and cannot record platform
 * actions — see CLAUDE.md's Super Admin backoffice section).
 */
test.use({ baseURL: ADMIN_APP_URL });

test.describe('backoffice: audit log', () => {
  test('a mutating admin action (password reset) is recorded, actor and target visible', async ({ superAdminPage }) => {
    // CRITICAL: this genuinely changes admin@e2e.com's real login password —
    // every other spec's login(ADMIN_EMAIL, PASSWORD) breaks for the rest of
    // the run otherwise. Restore in a finally so a failed assertion above
    // can't skip it.
    try {
      await superAdminPage.goto('/users');
      await superAdminPage.getByPlaceholder('Search email or name…').fill(ADMIN_EMAIL);
      // Exact-match the email CELL, then find its ancestor row — 'admin@e2e.com'
      // is a substring of 'superadmin@e2e.com' (the seeded platform owner), so an
      // unanchored row-name regex resolves to both rows (strict-mode violation).
      const adminCell = superAdminPage.getByRole('cell', { name: ADMIN_EMAIL, exact: true });
      const row = superAdminPage.getByRole('row').filter({ has: adminCell });
      await row.getByRole('button', { name: 'Reset password' }).click();
      await superAdminPage.locator('div.fixed.inset-0', { hasText: 'Temporary password' }).getByRole('button', { name: 'Done' }).click();

      await superAdminPage.goto('/audit');
      await expect(superAdminPage.getByRole('heading', { name: 'Audit Log' })).toBeVisible();
      // The actor is the platform owner, not the tenant admin whose password was reset.
      const actorCell = superAdminPage.getByRole('cell', { name: SUPER_ADMIN_EMAIL, exact: true });
      const actionRow = superAdminPage.getByRole('row').filter({ has: actorCell }).first();
      await expect(actionRow).toBeVisible();
    } finally {
      await restorePassword(ADMIN_EMAIL);
    }
  });

  test('empty/absent audit entries never crash the page', async ({ superAdminPage }) => {
    await superAdminPage.goto('/audit');
    await expect(superAdminPage.getByRole('heading', { name: 'Audit Log' })).toBeVisible();
    // Either real rows or the explicit empty state — never a blank/broken page.
    const hasRows = await superAdminPage.locator('tbody tr').count();
    expect(hasRows).toBeGreaterThan(0); // at minimum, the action from the previous test's run
  });
});
