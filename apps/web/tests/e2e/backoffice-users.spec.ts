import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL, ADMIN_EMAIL } from '../utils/env';
import { restorePassword } from '../utils/seed';

/**
 * Super Admin backoffice — Users page: cross-tenant listing + password reset.
 * A SEPARATE SPA/origin from the tenant app, hence the baseURL override.
 */
test.use({ baseURL: ADMIN_APP_URL });

// 'admin@e2e.com' is a substring of the seeded platform owner's own email
// ('superadmin@e2e.com'), so an unanchored row-name match resolves to BOTH
// rows (strict-mode violation). Exact-match the email CELL, then take its
// ancestor row.
const adminRow = (page: import('@playwright/test').Page) =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: ADMIN_EMAIL, exact: true }) });

test.describe('backoffice: users', () => {
  test('lists users across every tenant and can search', async ({ superAdminPage }) => {
    await superAdminPage.goto('/users');
    await expect(superAdminPage.getByRole('heading', { name: 'Users' })).toBeVisible();
    await expect(adminRow(superAdminPage)).toBeVisible();

    await superAdminPage.getByPlaceholder('Search email or name…').fill(ADMIN_EMAIL);
    await expect(adminRow(superAdminPage)).toBeVisible();
  });

  test('resetting a user\'s password shows a one-time temporary password', async ({ superAdminPage }) => {
    // CRITICAL: this genuinely changes admin@e2e.com's real login password —
    // every other spec's login(ADMIN_EMAIL, PASSWORD) breaks for the rest of
    // the run otherwise. Restore in a finally so a failed assertion above
    // can't skip it.
    try {
      await superAdminPage.goto('/users');
      await superAdminPage.getByPlaceholder('Search email or name…').fill(ADMIN_EMAIL);
      const row = adminRow(superAdminPage);
      await row.getByRole('button', { name: 'Reset password' }).click();

      const modal = superAdminPage.locator('div.fixed.inset-0', { hasText: 'Temporary password' });
      await expect(modal).toBeVisible();
      // A real generated secret — assert its shape, not a literal (it changes every run).
      const value = await modal.locator('.font-mono').textContent();
      expect(value, 'a non-trivial temporary password is shown').toBeTruthy();
      expect(value!.length).toBeGreaterThan(6);

      await modal.getByRole('button', { name: 'Done' }).click();
      await expect(modal).toHaveCount(0);
    } finally {
      await restorePassword(ADMIN_EMAIL);
    }
  });
});
