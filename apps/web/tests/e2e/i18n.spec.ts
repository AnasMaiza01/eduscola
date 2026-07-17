import { test, expect } from '../fixtures/auth';

/**
 * Language switching — must happen in place, with no page reload.
 *
 * The reload used to be load-bearing: autotranslate.ts rewrites text nodes
 * behind React's back, so React never restored the English on the way back.
 * Its cleanup now undoes those edits instead. These tests pin both halves —
 * the language really changes, AND the document is never torn down.
 */

/**
 * Both LanguageSwitchers are in the DOM (nav drawer + header); only the header
 * one is visible at desktop width, so match the one a user could actually click.
 */
function langButton(page: import('@playwright/test').Page, code: 'en' | 'fr') {
  return page.getByRole('button', { name: code, exact: true }).locator('visible=true');
}

/**
 * Mark the live document. Anything that survives a click proves the page was
 * never reloaded — a reload would build a new window and wipe this.
 */
async function markDocument(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__notReloaded = true));
}
async function documentSurvived(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as Record<string, unknown>).__notReloaded === true);
}

test.describe('language switching', () => {
  test('switching to French translates the shell without reloading', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await expect(adminPage.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
    await markDocument(adminPage);

    await langButton(adminPage, 'fr').click();

    // The FR map drives the shell — synchronous, no network involved.
    await expect(adminPage.getByRole('link', { name: 'Étudiants', exact: true })).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'Enseignants', exact: true })).toBeVisible();
    expect(await documentSurvived(adminPage), 'the page was not reloaded').toBe(true);
    expect(await adminPage.evaluate(() => document.documentElement.lang)).toBe('fr');
  });

  /**
   * Reported by a user (feedback #2, tenant x_institue): the Logout button
   * stayed English in French. It was hardcoded rather than passed through t(),
   * while the FR map carried a 'Sign out' key the shell never rendered — so the
   * translation existed and did nothing. The sidebar's "Users" had no FR entry
   * at all. The header and sidebar are outside <main>, so the auto-translator
   * never covers them: only the FR map can, and a miss shows as raw English.
   */
  test('every shell chrome label translates, including Logout', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await expect(adminPage.getByRole('button', { name: 'Logout' })).toBeVisible();

    await langButton(adminPage, 'fr').click();

    await expect(adminPage.getByRole('button', { name: 'Déconnexion' })).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Logout' })).toHaveCount(0);
    await expect(adminPage.getByRole('link', { name: 'Utilisateurs', exact: true })).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);
  });

  test('switching back to English restores it without reloading', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await langButton(adminPage, 'fr').click();
    await expect(adminPage.getByRole('link', { name: 'Étudiants', exact: true })).toBeVisible();

    await markDocument(adminPage);
    await langButton(adminPage, 'en').click();

    // This is the regression that made the reload necessary in the first place.
    await expect(adminPage.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'Étudiants', exact: true })).toHaveCount(0);
    expect(await documentSurvived(adminPage), 'the page was not reloaded').toBe(true);
    expect(await adminPage.evaluate(() => document.documentElement.lang)).toBe('en');
  });

  // NB: persistence across a reload is deliberately NOT tested here — the auth
  // fixture pins eduscola.lang='en' on every navigation to keep selectors stable,
  // so a reload in this suite always comes back English by design.

  /**
   * The tests above exercise the static FR map, which lives in the sidebar and
   * re-renders through React — they'd pass even with the auto-translator broken.
   * THIS one covers the part that actually needed fixing: autotranslate rewrites
   * text nodes inside <main> behind React's back, so only its own cleanup can
   * put the English back. The endpoint is stubbed (the real one is an LLM call),
   * which also keeps the run independent of Mistral.
   */
  test('auto-translated page content is restored when switching back', async ({ adminPage }) => {
    await adminPage.route('**/i18n/translate', async (route) => {
      const { texts } = route.request().postDataJSON() as { texts: string[] };
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        // A recognisable, reversible marker — we only care that the text was
        // swapped and then swapped back, not that the French is any good.
        body: JSON.stringify({ translations: texts.map((s) => `[fr] ${s}`) }),
      });
    });
    // The cache is keyed per language and persists in localStorage; a stale one
    // would satisfy the translator without ever calling our stub.
    await adminPage.goto('/dashboard/students');
    await adminPage.evaluate(() => localStorage.removeItem('eduscola.mt.fr'));

    const main = adminPage.locator('main');
    await expect(main.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    await markDocument(adminPage);

    await langButton(adminPage, 'fr').click();
    // The auto-translator has rewritten the page content in place.
    await expect(main.getByText('[fr] Students').first()).toBeVisible();

    await langButton(adminPage, 'en').click();
    // Without the restore, these markers would survive forever: React's vdom
    // still says "Students", so it never rewrites those nodes.
    await expect(main.getByText('[fr] ', { exact: false })).toHaveCount(0);
    await expect(main.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    expect(await documentSurvived(adminPage), 'the page was not reloaded').toBe(true);
  });

  test('switching repeatedly does not strand a half-translated page', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await expect(adminPage.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
    await markDocument(adminPage);

    // Rapid toggling is where an in-flight translation could land after the
    // restore and leave the shell stuck in the wrong language.
    for (let i = 0; i < 3; i++) {
      await langButton(adminPage, 'fr').click();
      await langButton(adminPage, 'en').click();
    }

    await expect(adminPage.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'Étudiants', exact: true })).toHaveCount(0);
    expect(await documentSurvived(adminPage), 'no reload happened at any point').toBe(true);
  });
});
