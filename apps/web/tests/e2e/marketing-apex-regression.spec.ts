import { test, expect } from '../fixtures/auth';

/**
 * Browser-level regression guard for "eduscola has no sign-in" (this session's
 * earlier change): the apex is marketing + register only, sign-in belongs to a
 * tenant's own subdomain. Verified directly against the current source
 * (LandingPage.tsx, MarketingLayout.tsx, ApplyPage.tsx, RegisterPage.tsx).
 *
 * NOT covered here: the actual `/login` → `/` redirect on the real apex.
 * App.tsx's `LoginRoute` only fires that redirect when `VITE_PUBLIC_DOMAIN` is
 * set AND the host resolves to no tenant — and this suite's webServer builds
 * the SPA WITHOUT VITE_PUBLIC_DOMAIN (plain localhost, no apex/tenant split),
 * specifically so this harness (and Playwright's own registration/auth specs)
 * keep working. So in THIS environment `/login` renders the real login form,
 * not a redirect — that behaviour is exercised by the (separate)
 * `frontend-sso.e2e.ts` backend suite instead, which builds two real SPA
 * variants. Asserting a redirect here would be testing a condition this
 * harness cannot produce.
 */
test.describe('marketing apex — no sign-in', () => {
  test('the landing page has no Sign in / Login link', async ({ page }) => {
    await page.goto('/?lang=en');
    await expect(page.getByRole('link', { name: /^sign in$/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^login$/i })).toHaveCount(0);
    // Signup is still very much present (LandingPage's own header CTA — it
    // does not share MarketingLayout's header, which says "Sign Up"). The page
    // repeats this CTA several times (hero, header, footer, …), so .first().
    await expect(page.getByRole('link', { name: 'Start Your Institution' }).first()).toBeVisible();
  });

  test('the landing page mobile menu has no Sign in / Login link', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/?lang=en');
    await expect(page.getByRole('link', { name: /^sign in$/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^login$/i })).toHaveCount(0);
  });

  test('the apply page has no Sign in link', async ({ page }) => {
    await page.goto('/apply?lang=en');
    await expect(page.getByRole('link', { name: /^sign in$/i })).toHaveCount(0);
  });

  test("the register form's footer points to the institution's own address, not an apex login", async ({ page }) => {
    await page.goto('/register?lang=en');
    await expect(page.getByText("Already have an account? Sign in at your institution's own web address.")).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create one' })).toHaveCount(0);
  });
});
