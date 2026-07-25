import { test, expect } from '../fixtures/auth';

/**
 * E-Learning / Moodle (/dashboard/lms, Admin-only route). .env.test leaves
 * MOODLE_URL/MOODLE_WS_TOKEN unset, so this exercises the documented safe
 * default: "Unconfigured → everything no-ops and the UI shows 'Not configured'".
 */
test.describe('lms (unconfigured)', () => {
  test('shows the "not connected" notice, no iframe, sync stays disabled', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/lms');
    await expect(adminPage.getByRole('heading', { name: 'E-Learning (Moodle)', level: 1 })).toBeVisible();
    await expect(adminPage.getByText('No Moodle connected yet')).toBeVisible();
    await expect(adminPage.locator('iframe')).toHaveCount(0);

    // Admin still sees the provisioning panel (not gated by `configured`), but
    // syncing is disabled with no MOODLE_URL/MOODLE_WS_TOKEN.
    await expect(adminPage.getByRole('heading', { name: 'User provisioning' })).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Sync all to Moodle' })).toBeDisabled();
  });

  test('a Manager is redirected away (Admin-only)', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/lms');
    await expect(managerPage).toHaveURL(/\/dashboard$/);
  });
});
