import { test, expect } from '../fixtures/auth';

const MOBILE = { width: 375, height: 812 };

/**
 * Responsive behaviour at phone width.
 *
 * The shell's sidebar is never unmounted — it is translated off-canvas
 * (`-translate-x-full`) below the `lg` breakpoint — so "hidden" is asserted on
 * its position/class, not on visibility.
 */
test.describe('responsive', () => {
  test('the dashboard sidebar collapses off-canvas at 375px and opens via the menu', async ({ adminPage }) => {
    await adminPage.setViewportSize(MOBILE);
    await adminPage.goto('/dashboard');

    const sidebar = adminPage.locator('aside');
    await expect(sidebar).toHaveClass(/-translate-x-full/);
    // Off-canvas for real: its box sits left of the viewport.
    const closed = await sidebar.boundingBox();
    expect(closed!.x).toBeLessThan(0);

    // The hamburger only exists below `lg`.
    const menu = adminPage.getByRole('button', { name: 'Open menu' });
    await expect(menu).toBeVisible();
    await menu.click();

    await expect(sidebar).toHaveClass(/translate-x-0/);
    // The drawer slides in over 200ms — poll rather than sample mid-transition.
    await expect
      .poll(async () => (await sidebar.boundingBox())!.x, { timeout: 5_000 })
      .toBeGreaterThan(-5);
    // The backdrop only exists while the drawer is open.
    await expect(adminPage.locator('div.fixed.inset-0.z-40')).toBeVisible();

    // Navigating closes the drawer again.
    await adminPage.getByRole('link', { name: 'Students' }).click();
    await expect(sidebar).toHaveClass(/-translate-x-full/);
  });

  test('the sidebar is docked (not off-canvas) on a desktop viewport', async ({ adminPage }) => {
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.goto('/dashboard');

    const sidebar = adminPage.locator('aside');
    await expect(sidebar).toBeVisible();
    const box = await sidebar.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    // No hamburger at desktop width.
    await expect(adminPage.getByRole('button', { name: 'Open menu' })).toBeHidden();
  });

  test('the landing page is responsive at phone width', async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.goto('/');

    // Marketing copy has changed since this test was written — assert the
    // current headline/subtitle rather than stale text.
    await expect(page.getByRole('heading', { level: 1 })).toContainText('every institution');
    await expect(page.getByText('EduScola is a multi-tenant educational platform')).toBeVisible();

    // No horizontal overflow — the classic mobile-layout bug.
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(MOBILE.width + 1);
  });
});
