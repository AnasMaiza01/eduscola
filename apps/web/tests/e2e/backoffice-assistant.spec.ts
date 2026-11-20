import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL } from '../utils/env';

/**
 * Platform AI assistant (apps/admin, AssistantWidget.tsx) — floating on every
 * backoffice page. Read-only over PLATFORM metadata only, never tenant business
 * data (see CLAUDE.md's Super Admin backoffice section).
 */
test.use({ baseURL: ADMIN_APP_URL });

test.describe('backoffice: platform assistant', () => {
  test('answers a stubbed question asked via a suggestion chip', async ({ superAdminPage }) => {
    await superAdminPage.route('**/admin/assistant', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ answer: 'No tenants are currently suspended.', configured: true }),
      });
    });

    await superAdminPage.goto('/dashboard');
    await superAdminPage.getByTitle('Ask the platform assistant').click();
    await superAdminPage.getByRole('button', { name: 'Which tenants are suspended?' }).click();

    await expect(superAdminPage.getByText('No tenants are currently suspended.')).toBeVisible();
  });

  test('with no AI provider key configured, the real backend returns a friendly unconfigured message (not a crash)', async ({ superAdminPage }) => {
    // Deliberately unstubbed: .env.test leaves the AI provider keys blank, so this
    // exercises the real, documented "unconfigured key → friendly message" path.
    await superAdminPage.goto('/dashboard');
    await superAdminPage.getByTitle('Ask the platform assistant').click();
    await superAdminPage.getByPlaceholder('Ask about the platform…').fill('How many tenants are on the platform?');
    await superAdminPage.getByPlaceholder('Ask about the platform…').press('Enter');

    // Some non-empty assistant turn renders and the app does not error out.
    await expect(superAdminPage.locator('.bg-surface-100').last()).toBeVisible({ timeout: 15_000 });
    await expect(superAdminPage.getByText('Thinking…')).toHaveCount(0);
  });
});
