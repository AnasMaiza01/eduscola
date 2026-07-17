import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth';
import { api, login } from '../utils/api';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * The floating "Report a problem" launcher.
 *
 * It stacks above the AI assistant's button, which only Enterprise gets — so on
 * any lower tier it must take the assistant's place rather than hover above an
 * empty slot. That gap is what a starter-tier user reported (feedback #1,
 * tenant x_institue); nothing covered this widget before.
 *
 * Tailwind: bottom-6 = 24px from the viewport bottom, bottom-24 = 96px.
 */
const BOTTOM_6 = 24;
const BOTTOM_24 = 96;

/** Distance from the launcher's bottom edge to the bottom of the viewport. */
async function gapBelowReportButton(page: Page): Promise<number> {
  const button = page.getByRole('button', { name: 'Report a problem' });
  await expect(button).toBeVisible();
  const box = (await button.boundingBox())!;
  return page.viewportSize()!.height - (box.y + box.height);
}

async function setTier(tier: 'starter' | 'enterprise'): Promise<void> {
  const admin = await login(ADMIN_EMAIL, PASSWORD);
  // PUT /subscription invalidates the tenant cache; a direct SQL write would not.
  await api('/subscription', { method: 'PUT', token: admin.token, body: { tier } });
}

test.describe('feedback widget placement', () => {
  // The fixture tenant is Enterprise and later specs depend on that, so restore
  // it after every test here — including after a failure.
  test.afterEach(async () => {
    await setTier('enterprise');
  });

  test('on Enterprise it stacks above the AI assistant', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await expect(adminPage.getByRole('button', { name: 'AI Assistant' })).toBeVisible();
    expect(await gapBelowReportButton(adminPage), 'raised to clear the assistant').toBeCloseTo(BOTTOM_24, -1);
  });

  test("on a starter tier it drops into the assistant's empty place", async ({ adminPage }) => {
    await setTier('starter');
    await adminPage.goto('/dashboard');

    // No assistant on starter — so there is nothing to stack above.
    await expect(adminPage.getByRole('button', { name: 'AI Assistant' })).toHaveCount(0);
    // The reported bug: the launcher floated at bottom-24 over an empty slot.
    expect(await gapBelowReportButton(adminPage), 'sits at the bottom, no gap').toBeCloseTo(BOTTOM_6, -1);
  });

  test('the launcher still opens the report form on a starter tier', async ({ adminPage }) => {
    await setTier('starter');
    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'Report a problem' }).click();
    await expect(adminPage.getByText('Display / layout issue')).toBeVisible();
  });
});
