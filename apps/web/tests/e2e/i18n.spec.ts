import type { Browser, Page, Request } from '@playwright/test';
import { test, expect, readSeed } from '../fixtures/auth';
import { login } from '../utils/api';
import { ADMIN_EMAIL, GATEWAY_URL, PASSWORD, TEACHER_EMAIL } from '../utils/env';

/**
 * Language switching (apps/web/src/i18n). One runtime for the dashboard and the public site:
 * static catalogues, `t()` at render time, nothing ever machine-translated or rewritten in the DOM.
 *
 * What the browser has to prove, beyond the unit tests (`npm run test:i18n`): the switch happens in
 * place (no reload, no data refetch, no call to a translation service), records and typed input
 * are left exactly as they are, and the preference survives navigation and a reload.
 */

/** The switcher's buttons are named "FR · Français" / "EN · English" (aria-label). */
function langButton(page: Page, name: 'Français' | 'English') {
  return page.getByRole('button', { name: new RegExp(`· ${name}$`) }).locator('visible=true');
}

async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__notReloaded = true));
}
async function documentSurvived(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as Record<string, unknown>).__notReloaded === true);
}
const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang);

/**
 * A signed-in page WITHOUT the fixture's language pin (the shared fixture forces English on every
 * navigation to keep other specs' selectors stable — which is exactly what persistence must not have).
 */
async function unpinnedPage(browser: Browser, email: string): Promise<Page> {
  const session = await login(email, PASSWORD);
  const context = await browser.newContext();
  await context.addInitScript(
    ([token, user]) => {
      if (sessionStorage.getItem('e2e.session-seeded') !== '1') {
        localStorage.setItem('eduscola.token', token as string);
        localStorage.setItem('eduscola.user', user as string);
        sessionStorage.setItem('e2e.session-seeded', '1');
      }
      sessionStorage.setItem('eduscola.mfaDismiss', '1');
    },
    [session.token, JSON.stringify(session.user)],
  );
  return context.newPage();
}

/** A call to the (former) machine-translation endpoint — not the dev server's `/src/i18n/…` modules. */
const isTranslationCall = (r: Request) => r.url().startsWith(GATEWAY_URL) && new URL(r.url()).pathname.includes('/i18n/');
/** A data request to the API (catalogue chunks are scripts, not fetch/xhr). */
const isApiCall = (r: Request) => r.url().startsWith(GATEWAY_URL) && (r.resourceType() === 'fetch' || r.resourceType() === 'xhr');

/** Requests the page sends while `action` runs. */
async function requestsDuring(page: Page, action: () => Promise<void>): Promise<Request[]> {
  const seen: Request[] = [];
  const onRequest = (r: Request) => seen.push(r);
  page.on('request', onRequest);
  await action();
  await page.waitForTimeout(800); // anything a re-render would have triggered has fired by now
  page.off('request', onRequest);
  return seen;
}

test.describe('language switching — dashboard', () => {
  test('switching translates the interface in place, without a reload, a refetch or a translation service', async ({ adminPage }) => {
    const seed = readSeed();
    await adminPage.goto('/dashboard/students');
    const main = adminPage.locator('main');
    await expect(main.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    // Which seeded records the list shows (as stored — the school's name order may reverse them).
    const shown = async () => (await main.innerText()).split('\n').map((l) => l.trim()).filter((l) => seed.students.some((s) => l.includes(s.name.split(' ')[0])));
    await expect.poll(async () => (await shown()).length).toBeGreaterThan(0);
    const recordsBefore = await shown();
    await markDocument(adminPage);

    const sent = await requestsDuring(adminPage, async () => {
      await langButton(adminPage, 'Français').click();
      await expect(main.getByRole('heading', { name: 'Étudiants', level: 1 })).toBeVisible();
    });
    expect(await htmlLang(adminPage)).toBe('fr');
    await expect(langButton(adminPage, 'Français')).toHaveAttribute('aria-pressed', 'true');
    expect(sent.filter(isTranslationCall), 'no translation-service call').toHaveLength(0);
    expect(sent.filter(isApiCall).map((r) => new URL(r.url()).pathname), 'no data is refetched because the language changed').toEqual([]);

    // Records are shown exactly as stored, in either language.
    expect(await shown()).toEqual(recordsBefore);

    const back = await requestsDuring(adminPage, async () => {
      await langButton(adminPage, 'English').click();
      await expect(main.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    });
    expect(back.filter(isApiCall)).toHaveLength(0);
    expect(await documentSurvived(adminPage), 'the page was never reloaded').toBe(true);
  });

  test('what the user typed is left exactly as typed', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/students');
    const search = adminPage.locator('main').getByRole('textbox').first();
    await search.fill('Ben Salah — groupe B');
    await langButton(adminPage, 'Français').click();
    await expect(adminPage.locator('main').getByRole('heading', { name: 'Étudiants', level: 1 })).toBeVisible();
    await expect(search).toHaveValue('Ben Salah — groupe B');
    await langButton(adminPage, 'English').click();
    await expect(search).toHaveValue('Ben Salah — groupe B');
  });

  test('a dialog switches with the page', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await langButton(adminPage, 'Français').click();
    await adminPage.getByRole('button', { name: 'Déconnexion' }).locator('visible=true').click();
    const dialog = adminPage.locator('div.fixed.inset-0').filter({ hasText: 'Déconnexion' }).last();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Annuler' })).toBeVisible();
  });

  test('rapid switching never strands a mixed page', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/students');
    await markDocument(adminPage);
    for (let i = 0; i < 4; i++) {
      await langButton(adminPage, 'Français').click();
      await langButton(adminPage, 'English').click();
    }
    await expect(adminPage.locator('main').getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    expect(await htmlLang(adminPage)).toBe('en');
    expect(await documentSurvived(adminPage)).toBe(true);
  });

  test('the choice persists across navigation and a reload, and is the same preference as the public site', async ({ browser }) => {
    const page = await unpinnedPage(browser, ADMIN_EMAIL);
    await page.goto('/dashboard/students');
    // First visit with nothing stored: French.
    await expect(page.locator('main').getByRole('heading', { name: 'Étudiants', level: 1 })).toBeVisible();
    await langButton(page, 'English').click();
    await expect(page.locator('main').getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();

    await page.goto('/dashboard/courses');
    expect(await htmlLang(page)).toBe('en');
    await page.reload();
    expect(await htmlLang(page)).toBe('en');
    await expect(langButton(page, 'English')).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/');
    expect(await htmlLang(page), 'the public site follows the same choice').toBe('en');
    expect(await page.evaluate(() => localStorage.getItem('eduscola.lang'))).toBe('en');
    await page.context().close();
  });

  test('role-based access is unchanged by the language', async ({ browser }) => {
    const page = await unpinnedPage(browser, TEACHER_EMAIL);
    await page.goto('/dashboard');
    const nav = page.locator('nav').first();
    const targets = () => nav.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    // The sidebar fills in as the subscription and permissions load — read it once it is stable.
    let before: (string | null)[] = [];
    await expect.poll(async () => {
      const now = await targets();
      const stable = now.length > 0 && JSON.stringify(now) === JSON.stringify(before);
      before = now;
      return stable;
    }, { intervals: [500] }).toBe(true);
    await langButton(page, 'English').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect.poll(targets, { message: 'same modules in both languages' }).toEqual(before);
    await page.goto('/dashboard/administration');
    await expect(page).not.toHaveURL(/\/dashboard\/administration$/);
    await page.context().close();
  });
});

test.describe('language switching — public site', () => {
  test('French by default, English on request, no reload', async ({ page }) => {
    await page.goto('/');
    expect(await htmlLang(page)).toBe('fr');
    await markDocument(page);
    const sent = await requestsDuring(page, async () => {
      await langButton(page, 'English').click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    });
    expect(sent.filter(isTranslationCall)).toHaveLength(0);
    expect(await documentSurvived(page)).toBe(true);
  });

  test('?lang= (the hreflang alternates) opens that language without storing it', async ({ page }) => {
    await page.goto('/?lang=en');
    expect(await htmlLang(page)).toBe('en');
    await expect(page.locator('link[rel="alternate"][hreflang="fr"]')).toHaveAttribute('href', /\?lang=fr$/);
    expect(await page.evaluate(() => localStorage.getItem('eduscola.lang'))).toBeNull();
  });
});
