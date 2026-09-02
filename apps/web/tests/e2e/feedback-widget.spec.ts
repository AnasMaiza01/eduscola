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

test.describe('feedback widget — screenshot area selection', () => {
  test('drag-select an area, capture it, and submit with the crop attached', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'Report a problem' }).click();
    await adminPage.getByRole('button', { name: 'Select area' }).click();
    await expect(adminPage.getByText('Faites glisser pour sélectionner une zone')).toBeVisible();

    const vp = adminPage.viewportSize()!;
    await adminPage.mouse.move(vp.width * 0.2, vp.height * 0.2);
    await adminPage.mouse.down();
    await adminPage.mouse.move(vp.width * 0.6, vp.height * 0.6, { steps: 10 });
    await adminPage.mouse.up();

    await adminPage.getByRole('button', { name: 'Capturer' }).click();
    await expect(adminPage.getByAltText('Selected area preview')).toBeVisible();

    await adminPage.locator('textarea').fill(`[e2e] area-selected screenshot ${Date.now()}`);
    await adminPage.getByRole('button', { name: 'Submit report' }).click();
    await expect(adminPage.getByText('Thanks — your report was sent to the team.')).toBeVisible();
  });

  test('Annuler exits selection mode back to the report panel, nothing captured', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'Report a problem' }).click();
    await adminPage.getByRole('button', { name: 'Select area' }).click();
    await expect(adminPage.getByText('Faites glisser pour sélectionner une zone')).toBeVisible();

    await adminPage.getByRole('button', { name: 'Annuler' }).click();
    await expect(adminPage.getByText('Faites glisser pour sélectionner une zone')).toHaveCount(0);
    // Back at the panel — Full page mode unchanged, no crop was ever captured.
    await expect(adminPage.getByRole('button', { name: 'Full page' })).toBeVisible();
    await expect(adminPage.getByAltText('Selected area preview')).toHaveCount(0);
  });

  test('the widget stays reachable and usable while an app modal is open', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/programs');
    await adminPage.getByRole('button', { name: 'Add Program' }).click();
    // A real modal is now open — scoped selector per tests/README (row icons/
    // other `.fixed` elements otherwise collide).
    await expect(adminPage.locator('div.fixed.inset-0.z-50')).toBeVisible();

    const reportBtn = adminPage.getByRole('button', { name: 'Report a problem' });
    await expect(reportBtn).toBeVisible();
    await reportBtn.click();
    await expect(adminPage.getByText('Display / layout issue')).toBeVisible();
  });
});
