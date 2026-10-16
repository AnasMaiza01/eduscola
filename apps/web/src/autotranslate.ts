import { apiTranslate } from './api';
import { FR } from './i18n';

/**
 * Whole-page auto-translation. When the app language isn't English, this walks
 * the text nodes of the page content, sends the UI strings to the LLM-backed
 * /i18n/translate endpoint (batched + cached in localStorage), and swaps the
 * text in place. A MutationObserver keeps newly-rendered content translated as
 * you navigate. Data protection: proper nouns / emails / codes / numbers are
 * filtered out client-side AND the server prompt keeps them unchanged, so
 * student names and identifiers are not altered.
 *
 * REVERSIBILITY. Swapping text in place happens behind React's back: React's
 * virtual DOM still believes the node says English, so on a language change it
 * compares "Dashboard" to "Dashboard", sees no diff, and never rewrites the
 * node — the translated text would survive forever (which is why switching
 * language used to reload the page). So every edit records the source text and
 * exactly what we wrote, and the cleanup returned by startAutoTranslate undoes
 * them. English is restored, not re-fetched, and switching costs no reload.
 */

type Cache = Record<string, string>;
const cacheKeyFor = (lang: string) => `eduscola.mt.${lang}`;

function loadCache(lang: string): Cache {
  try {
    return JSON.parse(localStorage.getItem(cacheKeyFor(lang)) || '{}') as Cache;
  } catch {
    return {};
  }
}
function saveCache(lang: string, c: Cache): void {
  try {
    localStorage.setItem(cacheKeyFor(lang), JSON.stringify(c));
  } catch {
    /* quota — ignore */
  }
}

/**
 * Text the STATIC catalogue has already rendered in the target language.
 *
 * `t()` translates from the reviewed dictionary in i18n.tsx before React ever
 * paints, so by the time this module walks the DOM those strings are correct
 * French already — but nothing here could tell them apart from untranslated
 * English, so they were collected, sent to the LLM and rewritten anyway. That
 * cost a round trip per catalogue string AND replaced reviewed wording with
 * whatever the model preferred, which is how the Pédagogiques tabs turned
 * `Planning des cours` into `Planification des cours`.
 *
 * Matching on the catalogue's VALUES is what makes adding a dictionary entry
 * actually remove an LLM call, rather than merely change what gets sent.
 * (A data string that happens to equal a catalogue value — a student named
 * "Date" — is skipped too, which is also what we want: data is not UI copy.)
 */
const CATALOGUE: Record<string, Set<string>> = { fr: new Set(Object.values(FR)) };
function alreadyInTargetLanguage(lang: string, text: string): boolean {
  return CATALOGUE[lang]?.has(text) ?? false;
}

/**
 * Drop markdown emphasis the model invented (feedback #378: the Users page
 * rendered "Compte **Teams**" and "les identifiants **TEAMS_***").
 *
 * The gateway strips this before caching, so new translations arrive clean —
 * but this cache is localStorage, has no TTL and no version, so a browser that
 * already stored the bad string would keep painting it forever. Applying the
 * same rule on READ repairs those without asking anyone to clear site data.
 * Only `**` is removed and only when the source had none, so a legitimate `**`
 * survives and the `TEAMS_*` glob on that page is untouched.
 */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F]/;
/**
 * A translation is refused when it turns Latin text into Arabic script for a
 * non-Arabic site (feedback #489: "Jouini" / "La Marsa" came back in Arabic on a
 * French page). The source is kept instead — also for entries a browser cached
 * before this guard existed, hence it is checked where the cache is READ too.
 */
const sane = (lang: string, source: string, translated: string): boolean =>
  lang === 'ar' || ARABIC.test(source) || !ARABIC.test(translated);

/** "student" is "étudiant", never "élève" (feedback #499) — mirrors the gateway rule, and repairs entries a browser cached earlier. */
function frenchStudentTerm(lang: string, source: string, translation: string): string {
  if (lang !== 'fr' || !/student/i.test(source)) return translation;
  return translation
    .replace(/\bélèves\b/g, 'étudiants').replace(/\bélève\b/g, 'étudiant')
    .replace(/\bÉlèves\b/g, 'Étudiants').replace(/\bÉlève\b/g, 'Étudiant');
}

function stripInventedMarkdown(source: string, translation: string): string {
  if (source.includes('**') || !translation.includes('**')) return translation;
  return translation.split('**').join('');
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NUMERIC = /^[\d.,:/%°+\-\s]+$/; // numbers, dates, times, percentages
// ALL-CAPS / code-like tokens: "ING-BIBD-2", "MASTERE-PRO-INFO", "PV_2024"
const CODE = /^[A-Z0-9][A-Z0-9._/-]*$/;

/** Should this raw text node value be translated (vs. left as data)? */
function translatable(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2) return false;
  if (!/\p{L}/u.test(s)) return false; // must contain a letter
  if (EMAIL.test(s)) return false;
  if (NUMERIC.test(s)) return false;
  if (CODE.test(s) && s === s.toUpperCase()) return false; // uppercase codes/ids
  return true;
}

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'NOSCRIPT']);

/**
 * Bookkeeping we hang off each node/element we edit, so the edit can be undone.
 * `source` is the text as React rendered it; `applied` is what we replaced it
 * with — kept so we can tell our own edit from a later React re-render.
 */
interface MtText extends Text {
  __mtLang?: string;
  __mtSource?: string;
  __mtApplied?: string;
}
type MtEl = Element & Record<string, string | undefined>;

/** Collect translatable text nodes under `root` not already handled for `lang`. */
function collectNodes(root: HTMLElement, lang: string): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n): number {
      const el = n.parentElement;
      if (!el) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      if (el.closest('[data-no-translate],[translate="no"]')) return NodeFilter.FILTER_REJECT;
      if ((n as MtText).__mtLang === lang) return NodeFilter.FILTER_REJECT; // already done this language
      if (!translatable(n.nodeValue || '')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let node: Node | null;
  while ((node = walker.nextNode())) out.push(node as Text);
  return out;
}

const ATTRS = ['placeholder', 'title', 'aria-label'];

interface AttrTarget {
  el: Element;
  attr: string;
  value: string;
}

/** Collect translatable placeholder/title/aria-label attributes under `root`. */
function collectAttrs(root: HTMLElement, lang: string): AttrTarget[] {
  const out: AttrTarget[] = [];
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach((el) => {
    if (el.closest('[data-no-translate],[translate="no"]')) return;
    for (const attr of ATTRS) {
      const value = el.getAttribute(attr);
      if (!value || !translatable(value)) continue;
      if ((el as MtEl)[`__mt_${attr}`] === lang) continue;
      out.push({ el, attr, value });
    }
  });
  return out;
}

/**
 * Bumped by every start/stop. A translation pass awaits the network, and the
 * language can change while it is in flight — an old pass must never apply its
 * text after the DOM has been restored, or the restore silently undoes itself.
 */
let generation = 0;

/**
 * Passes run one at a time, chained rather than dropped.
 *
 * This used to be a `running` boolean that made an overlapping pass return
 * immediately. With a single root that was harmless — the observer fired again
 * moments later. With SEVERAL roots it is not: the modal root's pass would be
 * dropped whenever <main> happened to be mid-flight, and nothing rescheduled
 * it, so a dialog could stay untranslated indefinitely. Chaining keeps the
 * "one network batch at a time" property without ever losing a pass.
 */
let queue: Promise<void> = Promise.resolve();
function schedule(root: HTMLElement, lang: string, gen: number): void {
  queue = queue.then(() => translateRoot(root, lang, gen)).catch(() => undefined);
}

/**
 * How many strings go in one request, and how many requests run at once.
 *
 * The endpoint's latency is dominated by the LLM WRITING the translations, so
 * it scales with the size of the batch, not with the number of requests:
 * measured at ~7 s for 20 strings, ~20 s for 60 and ~34 s for 100. Sixty
 * strings in one sequential request was therefore the worst of both — a long
 * generation that nothing else could overlap with. Twenty at a time, several
 * in flight, turns the same 60 strings from one 20 s wait into three ~7 s
 * waits that happen together.
 *
 * PARALLELISM IS CAPPED, and the cap is the point: the gateway allows ~100
 * authenticated requests per minute per IP (RATE_LIMIT_AUTH), which an
 * unbounded `Promise.all` over a large page would spend in one burst — and
 * the 429s would land on the page's own data requests, not just on
 * translation. Six in flight keeps a page's worth of translation well inside
 * the budget while still overlapping the waits.
 */
const CHUNK = 20;
const CONCURRENCY = 6;

/** Run `worker` over `items`, at most CONCURRENCY at a time. */
async function inParallel<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function translateRoot(root: HTMLElement, lang: string, gen: number): Promise<void> {
  if (gen !== generation) return;
  {
    const nodes = collectNodes(root, lang);
    const attrs = collectAttrs(root, lang);
    if (!nodes.length && !attrs.length) return;
    const cache = loadCache(lang);

    // Which distinct source strings still need a translation?
    const need = new Set<string>();
    for (const n of nodes) {
      const key = (n.nodeValue || '').trim();
      if (!(key in cache) && !alreadyInTargetLanguage(lang, key)) need.add(key);
    }
    for (const a of attrs) {
      const key = a.value.trim();
      if (!(key in cache) && !alreadyInTargetLanguage(lang, key)) need.add(key);
    }
    if (need.size) {
      const missing = [...need];
      const chunks: string[][] = [];
      for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK));
      await inParallel(chunks, async (chunk) => {
        try {
          const translated = await apiTranslate(chunk, lang);
          chunk.forEach((s, k) => (cache[s] = sane(lang, s, translated[k] ?? s) ? translated[k] ?? s : s));
        } catch {
          // Cache the originals so a failed chunk is not re-requested forever.
          chunk.forEach((s) => (cache[s] = s));
        }
      });
      saveCache(lang, cache);
    }

    // The language may have changed while we were awaiting the network. Applying
    // now would write the OLD language over a DOM that has already been restored.
    if (gen !== generation) return;

    // Apply to text nodes, preserving surrounding whitespace; mark done.
    for (const n of nodes) {
      const raw = n.nodeValue || '';
      const key = raw.trim();
      const tr = (sane(lang, key, cache[key] ?? '') ? frenchStudentTerm(lang, key, stripInventedMarkdown(key, cache[key] ?? '')) : '') || undefined;
      const t = n as MtText;
      if (tr && tr !== key) {
        const lead = raw.match(/^\s*/)?.[0] ?? '';
        const trail = raw.match(/\s*$/)?.[0] ?? '';
        const applied = lead + tr + trail;
        // Remember enough to undo this exact edit later.
        t.__mtSource = raw;
        t.__mtApplied = applied;
        n.nodeValue = applied;
      }
      t.__mtLang = lang;
    }
    // Apply to attributes.
    for (const a of attrs) {
      const tr = (sane(lang, a.value.trim(), cache[a.value.trim()] ?? '') ? frenchStudentTerm(lang, a.value.trim(), stripInventedMarkdown(a.value.trim(), cache[a.value.trim()] ?? '')) : '') || undefined;
      const el = a.el as MtEl;
      if (tr && tr !== a.value.trim()) {
        el[`__mtSource_${a.attr}`] = a.value;
        el[`__mtApplied_${a.attr}`] = tr;
        a.el.setAttribute(a.attr, tr);
      }
      el[`__mt_${a.attr}`] = lang;
    }
  }
}

/**
 * Undo every edit this module made under `root`, putting the English source
 * back, and clear the bookkeeping so the next language starts from scratch.
 *
 * Only OUR edits are reverted: if a node no longer holds exactly what we wrote,
 * React has re-rendered it since, and its text is already fresh source — writing
 * `__mtSource` back would resurrect a stale copy. The marks are cleared either
 * way, so the next language re-translates the node.
 */
function restoreRoot(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const t = node as MtText;
    if (t.__mtLang === undefined) continue;
    if (t.__mtApplied !== undefined && t.__mtSource !== undefined && t.nodeValue === t.__mtApplied) {
      t.nodeValue = t.__mtSource;
    }
    delete t.__mtLang;
    delete t.__mtSource;
    delete t.__mtApplied;
  }
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach((raw) => {
    const el = raw as MtEl;
    for (const attr of ATTRS) {
      const applied = el[`__mtApplied_${attr}`];
      const source = el[`__mtSource_${attr}`];
      if (applied !== undefined && source !== undefined && el.getAttribute(attr) === applied) {
        el.setAttribute(attr, source);
      }
      delete el[`__mt_${attr}`];
      delete el[`__mtSource_${attr}`];
      delete el[`__mtApplied_${attr}`];
    }
  });
}

let observers: MutationObserver[] = [];
let debounce: ReturnType<typeof setTimeout> | null = null;

/**
 * Start auto-translating the given roots into `lang`.
 *
 * SEVERAL roots, not one, because dialogs are portaled OUT of the page content:
 * `<main>` is one root and the body-level modal host (`modalHost()` in
 * components/ui/Modal) is the other. Before this, the translator only walked
 * <main>, so every modal in the dashboard stayed in English while the page
 * around it was translated (feedback #411). The modal host cannot simply live
 * inside <main> instead: a `position: fixed` backdrop breaks if any ancestor
 * carries a transform, which is the bug that put these portals on <body> in the
 * first place.
 *
 * Returns a cleanup function that puts the English source back, so callers can
 * switch language by simply re-running this effect: the outgoing language's
 * cleanup restores English, then the incoming language translates from it. For
 * English itself there is nothing to translate — the previous language's
 * cleanup has already restored the source.
 */
export function startAutoTranslate(roots: Array<HTMLElement | null>, lang: string): () => void {
  const live = roots.filter((r): r is HTMLElement => !!r);
  if (!live.length) return () => undefined;
  generation += 1;
  if (lang === 'en') return () => undefined;

  const gen = generation;
  // One debounce for all roots: a mutation anywhere re-runs every root, and a
  // root with nothing new returns immediately (its nodes are already marked).
  const run = () => {
    for (const root of live) schedule(root, lang, gen);
  };
  // Initial pass (let the first render settle), then keep up with re-renders.
  const initial = setTimeout(run, 150);
  observers = live.map((root) => {
    const observer = new MutationObserver(() => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(run, 250);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return observer;
  });

  return () => {
    // Bump first: abandons any pass still awaiting the network, so it cannot
    // re-apply its text after the restore below.
    generation += 1;
    clearTimeout(initial);
    if (debounce) clearTimeout(debounce);
    for (const observer of observers) observer.disconnect();
    observers = [];
    for (const root of live) restoreRoot(root);
  };
}
