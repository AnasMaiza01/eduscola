import { apiTranslate } from './api';

/**
 * Whole-page auto-translation. When the app language isn't English, this walks
 * the text nodes of the page content, sends the UI strings to the LLM-backed
 * /i18n/translate endpoint (batched + cached in localStorage), and swaps the
 * text in place. A MutationObserver keeps newly-rendered content translated as
 * you navigate. Data protection: proper nouns / emails / codes / numbers are
 * filtered out client-side AND the server prompt keeps them unchanged, so
 * student names and identifiers are not altered.
 *
 * English is the source language, so switching back to English reloads the page.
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

/** Collect translatable text nodes under `root` not already handled for `lang`. */
function collectNodes(root: HTMLElement, lang: string): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n): number {
      const el = n.parentElement;
      if (!el) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      if (el.closest('[data-no-translate],[translate="no"]')) return NodeFilter.FILTER_REJECT;
      const t = n as Text & { __mtLang?: string };
      if (t.__mtLang === lang) return NodeFilter.FILTER_REJECT; // already done this language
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
      if ((el as Element & Record<string, string>)[`__mt_${attr}`] === lang) continue;
      out.push({ el, attr, value });
    }
  });
  return out;
}

let running = false;

async function translateRoot(root: HTMLElement, lang: string): Promise<void> {
  if (running) return;
  running = true;
  try {
    const nodes = collectNodes(root, lang);
    const attrs = collectAttrs(root, lang);
    if (!nodes.length && !attrs.length) return;
    const cache = loadCache(lang);

    // Which distinct source strings still need a translation?
    const need = new Set<string>();
    for (const n of nodes) {
      const key = (n.nodeValue || '').trim();
      if (!(key in cache)) need.add(key);
    }
    for (const a of attrs) {
      const key = a.value.trim();
      if (!(key in cache)) need.add(key);
    }
    if (need.size) {
      const missing = [...need];
      for (let i = 0; i < missing.length; i += 60) {
        const chunk = missing.slice(i, i + 60);
        try {
          const translated = await apiTranslate(chunk, lang);
          chunk.forEach((s, k) => (cache[s] = translated[k] ?? s));
        } catch {
          chunk.forEach((s) => (cache[s] = s));
        }
      }
      saveCache(lang, cache);
    }

    // Apply to text nodes, preserving surrounding whitespace; mark done.
    for (const n of nodes) {
      const raw = n.nodeValue || '';
      const key = raw.trim();
      const tr = cache[key];
      const t = n as Text & { __mtLang?: string };
      if (tr && tr !== key) {
        const lead = raw.match(/^\s*/)?.[0] ?? '';
        const trail = raw.match(/\s*$/)?.[0] ?? '';
        n.nodeValue = lead + tr + trail;
      }
      t.__mtLang = lang;
    }
    // Apply to attributes.
    for (const a of attrs) {
      const tr = cache[a.value.trim()];
      if (tr && tr !== a.value.trim()) a.el.setAttribute(a.attr, tr);
      (a.el as Element & Record<string, string>)[`__mt_${a.attr}`] = lang;
    }
  } finally {
    running = false;
  }
}

let observer: MutationObserver | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

/**
 * Start auto-translating the given root (the page's <main>) into `lang`.
 * Returns a cleanup function. No-op for English (source language).
 */
export function startAutoTranslate(root: HTMLElement | null, lang: string): () => void {
  if (!root || lang === 'en') return () => undefined;

  const run = () => {
    void translateRoot(root, lang);
  };
  // Initial pass (let the first render settle), then keep up with re-renders.
  const initial = setTimeout(run, 150);
  observer = new MutationObserver(() => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(run, 250);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });

  return () => {
    clearTimeout(initial);
    if (debounce) clearTimeout(debounce);
    observer?.disconnect();
    observer = null;
  };
}
