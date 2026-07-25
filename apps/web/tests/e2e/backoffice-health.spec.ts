import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL } from '../utils/env';

/**
 * Super Admin backoffice — System Health page. Absent OPTIONAL services (NATS
 * on the in-memory bus, Redis unconfigured) must read "Not configured", never
 * "Down" — a healthy dev/test stack must not look falsely degraded.
 */
test.use({ baseURL: ADMIN_APP_URL });

test.describe('backoffice: system health', () => {
  test('renders overall status and every service row', async ({ superAdminPage }) => {
    await superAdminPage.goto('/health');
    await expect(superAdminPage.getByRole('heading', { name: 'System Health' })).toBeVisible();
    await expect(superAdminPage.getByText(/Overall: (OK|DEGRADED|DOWN)/)).toBeVisible();
    await expect(superAdminPage.locator('.card', { hasText: 'gateway' })).toBeVisible();
    await expect(superAdminPage.locator('.card', { hasText: 'database' })).toBeVisible();
  });

  test('the in-memory event bus (nats) shows "Not configured", not "Down"', async ({ superAdminPage }) => {
    await superAdminPage.goto('/health');
    const natsRow = superAdminPage.locator('.card', { hasText: 'nats' });
    await expect(natsRow).toBeVisible();
    await expect(natsRow.getByText('Not configured')).toBeVisible();
    await expect(natsRow.getByText('Down')).toHaveCount(0);
  });

  test('Refresh re-fetches without error', async ({ superAdminPage }) => {
    await superAdminPage.goto('/health');
    await superAdminPage.getByRole('button', { name: 'Refresh' }).click();
    await expect(superAdminPage.getByText(/Overall: (OK|DEGRADED|DOWN)/)).toBeVisible();
  });
});
