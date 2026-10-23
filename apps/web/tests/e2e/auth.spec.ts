import { test, expect } from '../fixtures/auth';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * Authentication journey — the real login form, in a real browser.
 */
test.describe('authentication', () => {
  test('login page loads with the credentials form', async ({ page }) => {
    await page.goto('/login?lang=en');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByPlaceholder('you@school.edu')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  test('SSO buttons are shown and point at the gateway (VITE_SSO_* enabled)', async ({ page }) => {
    await page.goto('/login?lang=en');
    const google = page.getByRole('link', { name: 'Sign in with Google' });
    const microsoft = page.getByRole('link', { name: 'Sign in with Microsoft' });
    await expect(google).toBeVisible();
    await expect(microsoft).toBeVisible();
    await expect(google).toHaveAttribute('href', /\/auth\/sso\/google(\?|$)/);
    await expect(microsoft).toHaveAttribute('href', /\/auth\/sso\/microsoft(\?|$)/);
    await expect(page.getByText('or continue with')).toBeVisible();
  });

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

  test('incorrect password shows an error and stays on /login', async ({ page }) => {
    await page.goto('/login?lang=en');
    await page.getByPlaceholder('you@school.edu').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill('definitely-the-wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('Wrong username or password')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    const token = await page.evaluate(() => localStorage.getItem('eduscola.token'));
    expect(token, 'no session is created on a failed login').toBeNull();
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
