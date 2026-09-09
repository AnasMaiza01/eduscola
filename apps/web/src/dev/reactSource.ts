/**
 * Read React's dev-only fiber metadata off a DOM node, so the Dev Editor can
 * tell the agent WHICH component and WHICH JSX line the developer clicked —
 * the thing that makes "change this" actionable on a compiled SPA, where the
 * DOM alone says nothing about where the markup came from.
 *
 * Dev builds only: `@vitejs/plugin-react` compiles JSX through `jsxDEV`, which
 * records `{ fileName, lineNumber }` on every element's fiber
 * (`fiber._debugSource`, the same data React DevTools' "jump to source" uses).
 * Production builds carry none of this, and this module is never shipped in
 * one (see App.tsx — the whole Dev Editor is tree-shaken out).
 */

export interface PickedComponent {
  name: string;
  /** Where this component is RENDERED FROM (its usage site), repo-relative `file:line`. */
  source: string | null;
}

export interface PickedElement {
  tag: string;
  id: string | null;
  classes: string[];
  text: string;
  role: string | null;
  ariaLabel: string | null;
  /** The JSX line that produced this very element, repo-relative `file:line`. */
  source: string | null;
  /** Innermost first. */
  components: PickedComponent[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fiber = any;

function fiberOf(el: Element): Fiber | null {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  return key ? (el as unknown as Record<string, Fiber>)[key] : null;
}

function sourceOf(fiber: Fiber): string | null {
  const s = fiber?._debugSource;
  if (!s?.fileName) return null;
  // Vite gives absolute paths; the repo-relative form is what the agent greps for.
  const file = String(s.fileName).replace(/^.*?\/eduscola2\//, '');
  return typeof s.lineNumber === 'number' ? `${file}:${s.lineNumber}` : file;
}

function nameOf(type: Fiber): string | null {
  if (!type) return null;
  if (typeof type === 'function') return type.displayName || type.name || null;
  if (typeof type === 'object') {
    if (type.render) return nameOf(type.render) ?? 'ForwardRef'; // forwardRef
    if (type.type) return nameOf(type.type); // memo
  }
  return null;
}

const NOISE = /^(Provider|Consumer|Fragment|Suspense|Context|Outlet|Routes?|Router|BrowserRouter|Navigate|StrictMode)$/;

export function describeElement(el: Element): PickedElement {
  const fiber = fiberOf(el);
  const components: PickedComponent[] = [];
  let f: Fiber = fiber?.return ?? null;
  let hops = 0;
  while (f && components.length < 12 && hops < 300) {
    const name = nameOf(f.type);
    if (name && !NOISE.test(name) && !name.endsWith('Provider')) components.push({ name, source: sourceOf(f) });
    f = f.return;
    hops += 1;
  }
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id || null,
    classes: Array.from(el.classList).slice(0, 12),
    text,
    role: el.getAttribute('role'),
    ariaLabel: el.getAttribute('aria-label'),
    source: sourceOf(fiber),
    components,
  };
}
