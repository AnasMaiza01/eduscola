import { test, expect } from '../fixtures/auth';
import { api, login } from '../utils/api';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * Subscription page + tier-gated nav.
 *
 * SubscriptionPage itself cannot CHANGE the tier — its button FILES A REQUEST
 * the platform team reviews (0043), and only an approval in the backoffice
 * applies a plan. So the tier change goes through PUT /subscription directly,
 * exactly like feedback-widget.spec.ts's own `setTier` helper; that route is
 * refused unless SELF_SERVICE_TIER_CHANGE is set, which .env.test does for this
 * stack. What this file tests is the CONSEQUENCE: the page's feature checklist
 * and the sidebar both react to the tier.
 *
 * `iso` is enterprise-only (packages/contracts/src/subscription.ts
 * ENTERPRISE_FEATURES) and every other spec file in this suite assumes an
 * enterprise tenant, so the tier is restored in afterEach — including after a
 * failed assertion — not as a trailing statement.
 */
async function setTier(tier: 'starter' | 'enterprise'): Promise<void> {
  const admin = await login(ADMIN_EMAIL, PASSWORD);
  await api('/subscription', { method: 'PUT', token: admin.token, body: { tier } });
}

test.describe('subscription', () => {
  test.afterEach(async () => {
    await setTier('enterprise');
  });

  test('the current plan and feature checklist render', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/subscription');
    await expect(adminPage.getByRole('heading', { name: 'Subscription', level: 1 })).toBeVisible();
    await expect(adminPage.getByText('Enterprise', { exact: true })).toBeVisible();
    // ISO is on the enterprise feature list.
    await expect(adminPage.getByText('ISO 21001')).toBeVisible();
  });

  test('downgrading to starter hides the ISO nav item once the subscription context reloads', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await expect(adminPage.getByRole('link', { name: 'ISO' })).toBeVisible();

    await setTier('starter');
    await adminPage.reload();

    await expect(adminPage.getByRole('link', { name: 'ISO' })).toHaveCount(0);

    await adminPage.goto('/dashboard/subscription');
    await expect(adminPage.getByText('Starter', { exact: true })).toBeVisible();
    // The checklist marks iso/ai/competency as OFF rather than removing the row.
    const isoRow = adminPage.locator('li', { hasText: 'ISO 21001' });
    await expect(isoRow).toBeVisible();
    await expect(isoRow.locator('svg')).toBeVisible(); // the X icon, not Check — colour asserted via class below
    await expect(isoRow).toHaveClass(/text-surface-400/);
  });

  test('the feature checklist lists available features before unavailable ones', async ({ adminPage }) => {
    await setTier('starter');
    await adminPage.goto('/dashboard/subscription');
    await expect(adminPage.getByText('Starter', { exact: true })).toBeVisible();

    // The Features card holds the only checklist on the page. Label TEXT is not
    // stable here (the shell autotranslates to French), so assert on the row
    // icons instead: an available row carries the emerald check, a locked row
    // the muted X. Starter unlocks exactly six of the twenty rows.
    const rows = adminPage.locator('h2', { hasText: /^Features$/ }).locator('xpath=..').locator('ul li');
    await expect(rows).toHaveCount(20);
    for (let i = 0; i < 6; i++) {
      await expect(rows.nth(i).locator('span.bg-emerald-100')).toBeVisible();
    }
    for (let i = 6; i < 20; i++) {
      await expect(rows.nth(i).locator('span.bg-emerald-100')).toHaveCount(0);
      await expect(rows.nth(i).locator('span.bg-surface-100')).toBeVisible();
    }
    // Spot-check the boundary by name: ISO 21001 is enterprise-only, sits at
    // catalogue index 18 (0-based), and must remain in the locked half — the
    // last locked row, straight after AI Assistant (locked) and before
    // Competency Management (locked). The label survives autotranslation.
    await expect(rows.nth(18)).toContainText('ISO 21001');
  });

  test('a direct hit on /dashboard/iso while on starter shows the upgrade prompt, not the ISO page', async ({ adminPage }) => {
    await setTier('starter');
    await adminPage.goto('/dashboard/iso');
    await expect(adminPage.getByText('is a premium feature')).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'View subscription' })).toBeVisible();
  });
});
