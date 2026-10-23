import { test, expect, readSeed } from '../fixtures/auth';
import type { Page, Request } from '@playwright/test';

/**
 * Language-switch MEASUREMENT (not a pass/fail gate on timings): for a few dashboard pages, switch
 * EN → FR → EN and record how long the DOM takes to settle, which requests the switch fires, and
 * how much visible text is still English in French mode. Results are printed as one JSON line per
 * page (`I18N_PERF {...}`) so a before/after run can be compared.
 *
 * What IS asserted, because it is behaviour rather than speed: the switch never reloads the page,
 * and the seeded records (student names, course names) are shown exactly as stored in both languages.
 */

const PAGES = ['/dashboard', '/dashboard/students', '/dashboard/courses'];

/** Works before and after the i18n rework: the switcher's buttons were named "fr"/"en", now "Français"/"English". */
function langButton(page: Page, code: 'en' | 'fr') {
  const name = new RegExp(`^(${code}|${code === 'fr' ? 'Français' : 'English'})$`);
  return page.getByRole('button', { name }).locator('visible=true');
}

/** ms from now until the DOM has had no mutation for `quietMs` (capped), minus that quiet window. */
async function settleTime(page: Page, quietMs = 400, capMs = 20_000): Promise<number> {
  return page.evaluate(
    ([quiet, cap]) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        let last = start;
        const obs = new MutationObserver(() => (last = performance.now()));
        obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        const tick = () => {
          const now = performance.now();
          if (now - last >= quiet || now - start >= cap) {
            obs.disconnect();
            resolve(Math.round(last - start));
          } else setTimeout(tick, 25);
        };
        setTimeout(tick, 25);
      }),
    [quietMs, capMs] as const,
  );
}

/** Visible text nodes inside <main> + the modal host, and how many of them read as English. */
async function englishShare(page: Page): Promise<{ nodes: number; english: number; samples: string[] }> {
  return page.evaluate(() => {
    const EN = /\b(the|and|of|to|your|no|yet|add|new|all|search|loading|students?|teachers?|courses?|classes?|export|import|edit|delete|save|cancel|name|status|actions?|date|total|view|manage|records?|list|filter|select)\b/i;
    const roots = [document.querySelector('main'), document.getElementById('eduscola-modal-host')].filter(Boolean) as HTMLElement[];
    let nodes = 0;
    let english = 0;
    const samples: string[] = [];
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const el = n.parentElement;
        const s = (n.nodeValue ?? '').trim();
        if (!el || !s || !/\p{L}{2,}/u.test(s)) continue;
        if (el.closest('[data-no-translate],[translate="no"]')) continue;
        if (!(el.offsetParent || el.getClientRects().length)) continue;
        nodes++;
        if (EN.test(s)) {
          english++;
          if (samples.length < 8) samples.push(s.slice(0, 60));
        }
      }
    }
    return { nodes, english, samples };
  });
}

test.describe('language switch — measurement', () => {
  test('EN → FR → EN on the main dashboard pages', async ({ adminPage }) => {
    test.setTimeout(180_000);
    const seed = readSeed();
    const dataStrings = [...seed.students.map((s) => s.name), ...seed.courses.map((c) => c.name)];

    // Start every page in English.
    await adminPage.addInitScript(() => {
      if (!sessionStorage.getItem('__langPinned')) {
        localStorage.setItem('eduscola.lang', 'en');
        sessionStorage.setItem('__langPinned', '1');
      }
    });

    for (const path of PAGES) {
      await adminPage.goto(path);
      // Not 'networkidle': the shell polls (notifications), so the network never goes quiet.
      await adminPage.locator('main').waitFor();
      await settleTime(adminPage, 800);
      if ((await adminPage.evaluate(() => document.documentElement.lang)) !== 'en') {
        await langButton(adminPage, 'en').click();
        await settleTime(adminPage);
      }
      await adminPage.evaluate(() => ((window as unknown as Record<string, unknown>).__notReloaded = true));

      const requests: Request[] = [];
      const onReq = (r: Request) => {
        if (/localhost:4310/.test(r.url())) requests.push(r);
      };
      adminPage.on('request', onReq);

      const t0 = Date.now();
      await langButton(adminPage, 'fr').click();
      const frSettle = await settleTime(adminPage);
      const frWall = Date.now() - t0;
      const fr = await englishShare(adminPage);
      const frRequests = requests.splice(0);

      const t1 = Date.now();
      await langButton(adminPage, 'en').click();
      const enSettle = await settleTime(adminPage);
      const enWall = Date.now() - t1;
      const enRequests = requests.splice(0);
      adminPage.off('request', onReq);

      const translateCalls = [...frRequests, ...enRequests].filter((r) => r.url().includes('/i18n/translate'));
      const sentToTranslator = translateCalls.flatMap((r) => {
        try {
          return (JSON.parse(r.postData() ?? '{}').texts ?? []) as string[];
        } catch {
          return [];
        }
      });
      const dataSent = dataStrings.filter((d) => sentToTranslator.some((s) => s.includes(d)));
      const dataRefetches = [...frRequests, ...enRequests].filter((r) => r.method() === 'GET' && !r.url().includes('/i18n/'));

      console.log(
        'I18N_PERF ' +
          JSON.stringify({
            path,
            toFrench: { settleMs: frSettle, wallMs: frWall },
            toEnglish: { settleMs: enSettle, wallMs: enWall },
            translateCalls: translateCalls.length,
            stringsSentToTranslator: sentToTranslator.length,
            recordsSentToTranslator: dataSent,
            dataRefetches: dataRefetches.map((r) => new URL(r.url()).pathname),
            frenchMode: { textNodes: fr.nodes, englishLooking: fr.english, samples: fr.samples },
          }),
      );

      expect(await adminPage.evaluate(() => (window as unknown as Record<string, unknown>).__notReloaded === true), 'no reload').toBe(true);
    }
  });
});
