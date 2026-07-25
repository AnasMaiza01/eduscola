import { translate, coverageFor } from './marketing-locale';

/**
 * Applies a validated catalogue to the public pages (cahier des charges §12).
 *
 * This is the same DOM-walking idea as `autotranslate.ts`, with the one
 * difference that matters: the replacement text comes from a static,
 * human-authored catalogue rather than from an LLM. It is therefore synchronous,
 * deterministic, and publishable — §12 forbids putting raw machine translation
 * in front of the public, and nothing here can produce any.
 *
 * REVERSIBILITY WORKS THE SAME WAY, AND FOR THE SAME REASON. Text is swapped
 * behind React's back: the virtual DOM still holds the English, so on a language
 * change React compares "Modules" with "Modules", sees no difference, and never
 * rewrites the node — the French would otherwise survive for ever. So every edit
 * records the source and exactly what was written, and `stop()` restores only
 * its own edits. A node that no longer matches what we wrote was re-rendered by
 * React in the meantime and is left alone.
 *
 * ATTRIBUTES ARE TRANSLATED TOO — `placeholder`, `aria-label`, `title` and
 * `alt`. Alt text in particular is a §15 requirement, and an English alt on a
 * French page is a worse accessibility outcome than an untranslated paragraph.
 */

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'NOSCRIPT']);
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'] as const;

interface Marked {
  __catSource?: string;
  __catApplied?: string;
  __catAttrs?: Record<string, { source: string; applied: string }>;
}

let observer: MutationObserver | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

/** Text nodes worth touching: skip whitespace, code blocks and data-like values. */
function walkTextNodes(root: HTMLElement, visit: (node: Text) => void): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const el = node.parentElement;
      if (!el) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      // Honour the same opt-out the legal pages already use: they are authored
      // in French and must never be re-translated by anything.
      if (el.closest('[data-no-translate],[translate="no"]')) return NodeFilter.FILTER_REJECT;
      const s = node.nodeValue ?? '';
      return s.trim().length > 1 && /\p{L}/u.test(s) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const found: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) found.push(n as Text);
  found.forEach(visit);
}

function applyOnce(root: HTMLElement, locale: string): void {
  walkTextNodes(root, (node) => {
    const marked = node as Text & Marked;
    const current = node.nodeValue ?? '';
    // Our own previous edit → re-translate from the recorded SOURCE, never from
    // the already-translated text (which would look nothing up and, worse,
    // could double-translate if a target string is also a source key).
    const source = marked.__catApplied === current && marked.__catSource !== undefined ? marked.__catSource : current;
    const next = translate(source, locale);
    if (next === current) return;
    marked.__catSource = source;
    marked.__catApplied = next;
    node.nodeValue = next;
  });

  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.closest('[data-no-translate],[translate="no"]')) return;
    const marked = el as HTMLElement & Marked;
    for (const attr of ATTRS) {
      const current = el.getAttribute(attr);
      if (!current || current.trim().length < 2) continue;
      const record = marked.__catAttrs?.[attr];
      const source = record && record.applied === current ? record.source : current;
      const next = translate(source, locale);
      if (next === current) continue;
      marked.__catAttrs = { ...(marked.__catAttrs ?? {}), [attr]: { source, applied: next } };
      el.setAttribute(attr, next);
    }
  });
}

function restore(root: HTMLElement): void {
  walkTextNodes(root, (node) => {
    const marked = node as Text & Marked;
    if (marked.__catSource !== undefined && marked.__catApplied === node.nodeValue) {
      node.nodeValue = marked.__catSource;
    }
    delete marked.__catSource;
    delete marked.__catApplied;
  });
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    const marked = el as HTMLElement & Marked;
    if (!marked.__catAttrs) return;
    for (const [attr, rec] of Object.entries(marked.__catAttrs)) {
      if (el.getAttribute(attr) === rec.applied) el.setAttribute(attr, rec.source);
    }
    delete marked.__catAttrs;
  });
}

/**
 * Start applying `locale` to `root`. Returns a cleanup that restores the source
 * language, so switching is: run the outgoing cleanup, start the incoming one.
 */
export function startCatalogueTranslate(root: HTMLElement | null, locale: string): () => void {
  if (!root) return () => undefined;
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  restore(root);
  if (locale === 'en') return () => undefined;

  applyOnce(root, locale);
  observer = new MutationObserver(() => {
    if (debounce) clearTimeout(debounce);
    // One frame's grace, so a burst of React commits is one pass rather than
    // one pass per node — and so we never fight a render mid-commit.
    debounce = setTimeout(() => applyOnce(root, locale), 60);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });

  return () => {
    if (debounce) clearTimeout(debounce);
    observer?.disconnect();
    observer = null;
    restore(root);
  };
}

/**
 * Measure how much of what is CURRENTLY on screen a locale covers.
 *
 * Used by the language switcher to decide whether to offer a language at all,
 * and by the e2e gate to report coverage as a number instead of an impression.
 * It reads the live DOM rather than a static string list because that is what a
 * visitor actually sees — including anything a CMS editor has published, which
 * no build-time extraction could know about.
 */
export function measureCoverage(root: HTMLElement | null, locale: string): number {
  if (!root) return 1;
  const strings: string[] = [];
  walkTextNodes(root, (node) => {
    const marked = node as Text & Marked;
    strings.push(marked.__catSource ?? node.nodeValue ?? '');
  });
  return coverageFor(locale, strings);
}
