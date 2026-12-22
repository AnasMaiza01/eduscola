import { test, expect } from '../fixtures/auth';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/** Authentication journey, in a real browser. The form's own states: tests/component/auth.test.tsx. */
test.describe('authentication', () => {
  test('successful login redirects to the dashboard', async ({ page }) => {
    await page.goto('/login?lang=en');
    // The form ships prefilled with the demo admin/admin — clear it first.
    await page.getByPlaceholder('you@school.edu').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.waitForURL('**/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // The session the SPA restores from is really there.
    const token = await page.evaluate(() => localStorage.getItem('eduscola.token'));
    expect(token, 'a JWT is stored after login').toBeTruthy();
  });

  test('logout clears the session and protects the dashboard', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'Logout' }).click(); // opens the confirm modal
    const confirmModal = adminPage.locator('div.fixed.inset-0', { hasText: 'Are you sure you want to sign out?' });
    await confirmModal.getByRole('button', { name: 'Logout' }).click();

    await adminPage.waitForURL('**/login');
    const token = await adminPage.evaluate(() => localStorage.getItem('eduscola.token'));
    expect(token, 'logout clears the stored session').toBeNull();

    // And the protected area now bounces back to the login page.
    await adminPage.goto('/dashboard');
    await adminPage.waitForURL('**/login');
    await expect(adminPage.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
});
