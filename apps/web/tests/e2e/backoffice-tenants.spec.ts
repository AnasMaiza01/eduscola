import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL } from '../utils/env';

/**
 * Super Admin backoffice (apps/admin) — Tenants page. A SEPARATE SPA/origin
 * from the tenant app, hence the baseURL override below.
 *
 * Suspend/unsuspend cycles on `acme` (auto-provisioned by apps/server/src/dev.ts's
 * bootstrap, unused by every other spec in this suite) — NEVER `e2e_ui_tenant`,
 * which every other concurrently-run spec in this suite depends on staying active.
 * Restored in afterEach regardless of pass/fail.
 */
test.use({ baseURL: ADMIN_APP_URL });

test.describe('backoffice: tenants', () => {
  test.afterEach(async ({ superAdminPage }) => {
    await superAdminPage.goto('/tenants');
    const row = superAdminPage.getByRole('row', { name: /acme/i });
    if (await row.getByRole('button', { name: 'Unsuspend' }).count()) {
      await row.getByRole('button', { name: 'Unsuspend' }).click();
    }
  });

  test('lists every tenant on the platform, including the seeded fixture and acme', async ({ superAdminPage }) => {
    await superAdminPage.goto('/tenants');
    await expect(superAdminPage.getByRole('heading', { name: 'Tenants' })).toBeVisible();
    await expect(superAdminPage.getByRole('row', { name: /e2e_ui_tenant|E2E UI Tenant/i })).toBeVisible();
    await expect(superAdminPage.getByRole('row', { name: /acme/i })).toBeVisible();
  });

  test('opens a tenant detail page with usage vs. limits', async ({ superAdminPage }) => {
    await superAdminPage.goto('/tenants');
    await superAdminPage.getByRole('link', { name: /acme/i }).click();
    await expect(superAdminPage.getByRole('heading', { name: /acme/i })).toBeVisible();
    await expect(superAdminPage.getByText('Usage vs. limits')).toBeVisible();
    await expect(superAdminPage.getByText('Students')).toBeVisible();
  });

  test('suspend then unsuspend a tenant', async ({ superAdminPage }) => {
    await superAdminPage.goto('/tenants');
    const row = superAdminPage.getByRole('row', { name: /acme/i });
    await row.getByRole('button', { name: 'Suspend' }).click();

    const modal = superAdminPage.locator('div.fixed.inset-0');
    await modal.getByRole('button', { name: 'Suspend tenant' }).click();

    await expect(row.getByText('Suspended')).toBeVisible();

    await row.getByRole('button', { name: 'Unsuspend' }).click();
    await expect(row.getByText('Active')).toBeVisible();
  });
});
