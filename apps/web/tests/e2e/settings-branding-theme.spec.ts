import { test, expect } from '../fixtures/auth';

/**
 * Settings — brand colours + the predefined theme catalogue.
 *
 * Runtime theming works by rewriting CSS variables on <html> (apps/web/src/
 * theme.ts): `--brand-600` holds the primary colour as a SPACE-SEPARATED RGB
 * triplet (e.g. "3 105 161" for #0369A1), never a hex string — that is what
 * `tailwind.config.js`'s `rgb(var(--brand-600) / <alpha-value>)` palettes read.
 *
 * Selecting a named theme OVERRIDES the custom brand colours (SettingsPage.tsx
 * comment on ThemePicker) — its effective primary/secondary come from
 * `packages/contracts/src/theme.ts`'s catalogue via the gateway's
 * `resolveTenantTheme()`, not from whatever hex an Admin typed in. "Default" is
 * the one theme that means "use my own custom colours" again.
 *
 * This tenant is enterprise, so every one of the 8 catalogue themes is
 * unlocked (no lock badge expected). "Ocean" (#0369A1 / accent #38BDF8) is
 * used because it needs only the starter tier and is unambiguous — not the
 * currently-active "Default".
 *
 * Deviation from a literal "sign-in page reflects the new theme" check: this
 * suite's web app runs on bare `localhost` (no tenant subdomain), and
 * `getTenantCode()` returns null there — so the public branding fetch on a
 * SIGNED-OUT /login never sends X-Tenant-Code and cannot resolve this tenant
 * at all in this harness (verified in apps/web/src/api.ts / branding.tsx).
 * That is an environment constraint, not a product bug — the equivalent is
 * already covered against a real subdomain by the backend
 * `e2e:tenant-branding` / `e2e:tenant-themes` suites. What IS verified here is
 * the same CSS-variable mechanism on the AUTHENTICATED dashboard, which does
 * not depend on subdomain resolution (it reads the JWT's tenant).
 *
 * Both colours and theme are tenant-wide state every other spec assumes at
 * defaults, so both are restored in afterEach, not a trailing statement.
 */
const OCEAN_PRIMARY_RGB = '3 105 161'; // #0369A1
const DEFAULT_PRIMARY_RGB = '10 102 224'; // #0A66E0, DEFAULT_PRIMARY_COLOR

async function brandVar(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-600').trim());
}

/**
 * `<input type="color">` is unreliable with Playwright's `.fill()` across
 * browsers/versions, so the value is set directly and a native 'input' event
 * dispatched — React's onChange listens for exactly that (this is the
 * standard reliable way to drive a controlled color/range input in tests).
 */
async function setColorInput(page: import('@playwright/test').Page, ariaLabel: string, hex: string): Promise<void> {
  await page.getByLabel(ariaLabel).evaluate((el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, hex);
}

test.describe('settings — branding & theme', () => {
  test.afterEach(async ({ adminPage }) => {
    // Restore custom colours to the platform defaults...
    await adminPage.goto('/dashboard/settings');
    await setColorInput(adminPage, 'Primary colour', '#0A66E0');
    await setColorInput(adminPage, 'Secondary colour', '#06B6D4');
    await adminPage.getByRole('button', { name: 'Save changes' }).click();
    await expect(adminPage.getByText('Saved', { exact: true })).toBeVisible();
    // ...and the theme back to Default (the "use my own colours" theme).
    const defaultCard = adminPage.locator('button', { hasText: 'Default' }).first();
    await defaultCard.click();
    await expect(adminPage.locator('button', { hasText: 'Default' }).first().getByText('Active')).toBeVisible();
  });

  test('setting a custom primary colour re-themes the dashboard', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/settings');
    await expect(adminPage.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();

    expect(await brandVar(adminPage)).toBe(DEFAULT_PRIMARY_RGB);

    await setColorInput(adminPage, 'Primary colour', '#0369A1');
    await adminPage.getByRole('button', { name: 'Save changes' }).click();
    await expect(adminPage.getByText('Saved', { exact: true })).toBeVisible();

    expect(await brandVar(adminPage)).toBe(OCEAN_PRIMARY_RGB);
  });

  test('the theme catalogue lists all 8 themes unlocked (enterprise tenant), and picking one overrides custom colours', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/settings');

    // Scoped to <button> (each ThemeCard IS a button) — "Default" also appears
    // inside the picker's own prose ("choose Default to use your own again"),
    // which would otherwise make an unscoped getByText ambiguous.
    for (const name of ['Default', 'Ocean', 'Forest', 'Sunset', 'Midnight', 'Premium Dark', 'Elegant', 'Vibrant']) {
      await expect(adminPage.locator('button', { hasText: name })).toHaveCount(1);
    }
    // Enterprise tenant → no lock badges anywhere in the catalogue.
    await expect(adminPage.getByText(/^(Starter|Professional|Enterprise)$/)).toHaveCount(0);

    const oceanCard = adminPage.locator('button', { hasText: 'Ocean' }).first();
    await oceanCard.click();
    await expect(oceanCard.getByText('Active')).toBeVisible();

    // Overrides whatever custom colour was set — dashboard now shows Ocean's own.
    expect(await brandVar(adminPage)).toBe(OCEAN_PRIMARY_RGB);
  });
});
