import { translate } from '../i18n/runtime';
import type { AssistantScreen, AssistantScreenNode, AssistantUiRole, AssistantUiStep } from '../api';

/**
 * The assistant's hands on the user's screen.
 *
 *  - `readScreen()` reads what the screen shows (visible text and the controls
 *    on it) and gives each control a ref (`data-assistant-ref`), so the model
 *    can say "click e12". When a dialog is open only the dialog is read: the
 *    page behind it is inert for the user too.
 *  - `runStep()` carries out one step: open a page, click, fill fields.
 *  - Every request that would change data while the assistant works (any
 *    method but GET/HEAD/OPTIONS) waits for the user's approval in the
 *    conversation: that is the guard, whatever button the click hit. Clicks
 *    that look like a commit (save, send, delete, a submit button, the action
 *    button of a dialog) ask BEFORE the click, so the user reviews the form.
 *
 * The browser decides what needs approval, never the model or the server.
 * Nothing in the assistant's own panel or in the problem-report widget
 * (`data-assistant-ignore`) is ever read or touched.
 */

const REF_ATTR = 'data-assistant-ref';
const IGNORE = '[data-assistant-ignore]';
const REF = /^e\d{1,6}$/;
let refSeq = 0;

const MAX_NODES = 900;
const MAX_CONTROLS = 400;
const MAX_CHARS = 24_000;
const MAX_OPTIONS = 60;

/** One line, no control characters, bounded (the server refuses anything else). */
function clean(text: string | null | undefined, max: number): string {
  return (text ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, max).trim();
}

function shown(el: Element): boolean {
  if (el.getAttribute('aria-hidden') === 'true' || (el as HTMLElement).hidden) return false;
  const check = (el as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean }).checkVisibility;
  if (check) return check.call(el, { visibilityProperty: true });
  return el.getClientRects().length > 0;
}

/** The open modal, if any: the last `aria-modal` dialog outside the assistant's own panel. */
function openDialog(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"], [role="alertdialog"]'))
    .filter((d) => !d.closest(IGNORE) && shown(d));
  return dialogs[dialogs.length - 1] ?? null;
}

function dialogTitle(dialog: HTMLElement): string {
  const by = dialog.getAttribute('aria-labelledby');
  return clean(dialog.getAttribute('aria-label') ?? (by ? document.getElementById(by)?.textContent : dialog.querySelector('h1, h2, h3')?.textContent), 200);
}

const ROLE_MAP: Record<string, AssistantUiRole> = {
  button: 'button', link: 'link', tab: 'tab', checkbox: 'checkbox', switch: 'checkbox', radio: 'radio',
  option: 'option', menuitem: 'menuitem', menuitemcheckbox: 'menuitem', menuitemradio: 'menuitem',
  textbox: 'textbox', searchbox: 'textbox', combobox: 'textbox',
};

function roleOf(el: Element): AssistantUiRole | null {
  const explicit = el.getAttribute('role');
  if (explicit && ROLE_MAP[explicit]) {
    // A combobox that is not a text field (a button opening a list) behaves like a button.
    if (explicit === 'combobox' && !(el instanceof HTMLInputElement)) return 'button';
    return ROLE_MAP[explicit];
  }
  if (el instanceof HTMLButtonElement || el.tagName === 'SUMMARY') return 'button';
  if (el instanceof HTMLAnchorElement) return el.hasAttribute('href') ? 'link' : null;
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  if (el instanceof HTMLInputElement) {
    switch (el.type) {
      case 'hidden': case 'file': case 'range': case 'color': case 'image': return null;
      case 'checkbox': return 'checkbox';
      case 'radio': return 'radio';
      case 'button': case 'submit': case 'reset': return 'button';
      default: return 'textbox';
    }
  }
  return null;
}

/** Text of a label, without the text of the controls it wraps (a select's options, say). */
function labelText(label: Element): string {
  let out = '';
  label.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) out += n.textContent ?? '';
    else if (n instanceof Element && !roleOf(n) && !n.querySelector('input, select, textarea')) out += ` ${n.textContent ?? ''}`;
  });
  return clean(out, 200);
}

const FIELDS = 'input, select, textarea';

/**
 * The name the user reads for a control. The app's forms mostly put a bare
 * <label> just before the field, without `for` (see tests/utils/ui.ts
 * fieldByLabel), so that pattern is resolved too.
 */
function nameOf(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return clean(aria, 200);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const text = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    if (clean(text, 200)) return clean(text, 200);
  }
  const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
  if (field) {
    if (el.id) {
      const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (forLabel && labelText(forLabel)) return labelText(forLabel);
    }
    const wrapping = el.closest('label');
    if (wrapping && labelText(wrapping)) return labelText(wrapping);
    let scope: Element | null = el.parentElement;
    for (let depth = 0; scope && depth < 3; depth += 1, scope = scope.parentElement) {
      const labels = Array.from(scope.querySelectorAll('label')).filter((l) => l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      const label = labels[labels.length - 1];
      if (label) {
        // The label belongs to this field only if no other field sits between them.
        const next = Array.from(scope.querySelectorAll(FIELDS)).find((f) => label.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
        if (next === el && labelText(label)) return labelText(label);
        break;
      }
    }
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return clean(placeholder, 200);
  }
  if (el instanceof HTMLInputElement && (el.type === 'submit' || el.type === 'button')) return clean(el.value, 200);
  // An icon button (an svg, an emoji) reads by its title.
  const text = clean(el.textContent, 200);
  return /[\p{L}\p{N}]/u.test(text) ? text : clean(el.getAttribute('title'), 200) || text;
}

function refOf(el: Element): string {
  let ref = el.getAttribute(REF_ATTR);
  if (!ref || !REF.test(ref)) {
    ref = `e${++refSeq}`;
    el.setAttribute(REF_ATTR, ref);
  }
  return ref;
}

// ── What asks for approval before a click ───────────────────────────────────

/** Labels of buttons that commit something (EN + FR stems). */
const COMMIT = /\b(save|submit|send|delete|remove|confirm|validate|approve|reject|decline|publish|import|archive|restore|pay|sign|generate|apply|assign|enrol|enroll|invite|reset|accept|finali[sz]e|mark|update|create|transfer|duplicate|upload|post)\b|enregistr|soumet|envoy|supprim|retir|confirm|valid|approuv|rejet|refus|publi|import|archiv|restaur|payer|encaiss|signer|génér|appliqu|affect|attribu|inscri|invit|réinitialis|accept|clôtur|finalis|marquer|mettre à jour|transf|dupliqu|créer|téléverser|déposer/i;
/** Buttons of a dialog that only move around it. */
const NAVIGATIONAL = /\b(cancel|close|back|previous|next|show|hide|more|less)\b|annuler|fermer|retour|précédent|suivant|afficher|masquer|plus|moins/i;

function isSubmit(el: Element): boolean {
  if (el instanceof HTMLButtonElement) return el.type === 'submit' && !!el.form;
  return el instanceof HTMLInputElement && el.type === 'submit';
}

/** Whether a click on this control waits for the user's approval first. */
export function asksApproval(el: HTMLElement): boolean {
  const role = roleOf(el);
  if (role !== 'button' && role !== 'menuitem') return false;
  if (el.hasAttribute('aria-expanded') || el.getAttribute('aria-haspopup')) return false;
  if (isSubmit(el)) return true;
  const label = nameOf(el);
  if (COMMIT.test(label)) return true;
  // Inside a dialog the buttons that are not navigation are its actions.
  const dialog = el.closest('[role="dialog"], [role="alertdialog"]');
  return !!dialog && !!label && !NAVIGATIONAL.test(label);
}

// ── Reading the screen ──────────────────────────────────────────────────────

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'svg', 'SVG', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT']);
const BLOCK = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'TR', 'TABLE', 'THEAD', 'TBODY', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'FORM', 'FIELDSET', 'LEGEND', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'HR', 'MAIN', 'FIGURE', 'BLOCKQUOTE', 'PRE', 'LABEL']);
const CELL = new Set(['TD', 'TH']);

function control(el: HTMLElement, role: AssistantUiRole): AssistantScreenNode {
  const node: Extract<AssistantScreenNode, { ref: string }> = { ref: refOf(el), role, name: nameOf(el) };
  if (el instanceof HTMLInputElement && role === 'textbox') {
    if (el.type !== 'text') node.type = clean(el.type, 20);
    node.value = el.type === 'password' ? (el.value ? '(hidden)' : '') : clean(el.value, 600);
    if (!node.value) delete node.value;
  } else if (el instanceof HTMLTextAreaElement) {
    const v = clean(el.value, 600);
    if (v) node.value = v;
  } else if (el instanceof HTMLSelectElement) {
    const options = Array.from(el.options).filter((o) => !o.disabled || o.selected);
    node.options = options.slice(0, MAX_OPTIONS).map((o) => clean(o.textContent, 120) || clean(o.value, 120)).filter(Boolean);
    const current = el.selectedOptions[0];
    if (current) node.value = clean(current.textContent, 600);
    if (options.length > MAX_OPTIONS) node.name = clean(`${node.name} (${options.length} options, first ${MAX_OPTIONS} listed)`, 200);
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) node.checked = el.checked;
  else if (el.hasAttribute('aria-checked')) node.checked = el.getAttribute('aria-checked') === 'true';
  if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'page') node.selected = true;
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') node.disabled = true;
  if ((el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true') node.required = true;
  if (asksApproval(el)) node.approval = true;
  return node;
}

/** What the screen shows now, in document order. Assigns refs as it goes. */
export function readScreen(): AssistantScreen {
  const dialog = openDialog();
  const root = dialog ?? document.querySelector('main') ?? document.body;
  const nodes: AssistantScreenNode[] = [];
  let line = '';
  let chars = 0;
  let controls = 0;
  let truncated = false;

  const flush = () => {
    const text = clean(line, 2000);
    line = '';
    if (!text) return;
    // A long run is split, the server takes 600 characters per text item.
    for (let i = 0; i < text.length && !truncated; i += 600) push({ text: text.slice(i, i + 600) });
  };
  const push = (node: AssistantScreenNode) => {
    const size = 'text' in node ? node.text.length : node.name.length + (node.value?.length ?? 0) + 20;
    if (nodes.length >= MAX_NODES || chars + size > MAX_CHARS) {
      truncated = true;
      return;
    }
    nodes.push(node);
    chars += size;
  };

  const walk = (node: Node) => {
    if (truncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      line += node.textContent ?? '';
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (SKIP.has(node.tagName) || node.matches(IGNORE)) return;
    if (node !== root && !shown(node)) return;
    const role = roleOf(node);
    if (role && node !== root) {
      flush();
      if (controls < MAX_CONTROLS) {
        controls += 1;
        push(control(node, role));
      } else truncated = true;
      return;
    }
    const block = BLOCK.has(node.tagName);
    if (block) flush();
    node.childNodes.forEach(walk);
    if (CELL.has(node.tagName)) line += ' | ';
    if (block) flush();
  };
  walk(root);
  flush();
  return { scope: dialog ? 'dialog' : 'page', ...(dialog && dialogTitle(dialog) ? { dialog: dialogTitle(dialog) } : {}), nodes, ...(truncated ? { truncated } : {}) };
}

// ── The request guard ───────────────────────────────────────────────────────

/** What the user is asked to approve, in the conversation. */
export type ApprovalRequest =
  | { kind: 'click'; target: string; where: string | null; fields: Array<{ label: string; value: string }>; element: HTMLElement }
  | { kind: 'request'; method: string; path: string };

export type Approver = (req: ApprovalRequest) => Promise<boolean>;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** The assistant's own calls and the page-view beacon change nothing for the school. */
const EXEMPT = [/\/ai\/assistant\//, /\/public\/events$/];

interface Guard {
  approver: Approver;
  /** The step in progress was approved by the user: its requests go through. */
  approved: boolean;
  inflight: number;
  asking: number;
}
let guard: Guard | null = null;
let releaseTimer: number | undefined;
let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const g = guard;
    if (!g) return real(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    g.inflight += 1;
    try {
      if (!SAFE_METHODS.has(method) && !EXEMPT.some((re) => re.test(url.pathname)) && !g.approved) {
        g.asking += 1;
        let yes = false;
        try {
          yes = await g.approver({ kind: 'request', method, path: url.pathname });
        } finally {
          g.asking -= 1;
        }
        if (!yes) throw new TypeError(translate('Cancelled: you did not approve this change.'));
        g.approved = true;
      }
      return await real(input, init);
    } finally {
      g.inflight -= 1;
    }
  };
}

/**
 * Turns the guard on for the assistant's work. It stays on between steps (a
 * page may save a moment after a click) and a few seconds after the turn ends.
 */
export function holdGuard(approver: Approver): void {
  install();
  window.clearTimeout(releaseTimer);
  if (!guard) guard = { approver, approved: false, inflight: 0, asking: 0 };
  else guard.approver = approver;
}
export function releaseGuard(afterMs = 3000): void {
  window.clearTimeout(releaseTimer);
  releaseTimer = window.setTimeout(() => {
    if (guard && guard.asking === 0) guard = null;
    else releaseGuard(afterMs);
  }, afterMs);
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Until the page is quiet: no request in flight, no DOM change for a moment. Never while the user is deciding. */
async function settle(): Promise<void> {
  let changed = Date.now();
  const observer = new MutationObserver(() => { changed = Date.now(); });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const started = Date.now();
  let paused = 0;
  try {
    await wait(150);
    for (;;) {
      if (guard?.asking) {
        const t = Date.now();
        await wait(150);
        paused += Date.now() - t;
        continue;
      }
      const quiet = Date.now() - changed > 350 && !(guard?.inflight);
      if (quiet || Date.now() - started - paused > 6000) return;
      await wait(100);
    }
  } finally {
    observer.disconnect();
  }
}

// ── Carrying out a step ─────────────────────────────────────────────────────

function byRef(ref: string): HTMLElement | null {
  if (!REF.test(ref)) return null;
  const el = document.querySelector<HTMLElement>(`[${REF_ATTR}="${ref}"]`);
  if (!el || el.closest(IGNORE) || !el.isConnected) return null;
  // With a dialog open, the page behind it is out of reach, as it is for the user.
  const dialog = openDialog();
  if (dialog && !dialog.contains(el)) return null;
  return el;
}

/** The label of the control behind a ref, for the panel's "Clicking «…»" line. */
export function targetName(ref: string): string | null {
  const el = byRef(ref);
  return el ? nameOf(el) || null : null;
}

function flash(el: HTMLElement): void {
  const before = el.style.outline;
  const offset = el.style.outlineOffset;
  el.style.outline = '2px solid rgb(var(--brand-500, 59 130 246))';
  el.style.outlineOffset = '2px';
  window.setTimeout(() => { el.style.outline = before; el.style.outlineOffset = offset; }, 1800);
}

/** A real click, with the pointer events that pickers commit on (EntityPicker uses onMouseDown). */
function press(el: HTMLElement): void {
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const opts = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new PointerEvent('pointerdown', opts));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  el.focus({ preventScroll: true });
  el.dispatchEvent(new PointerEvent('pointerup', opts));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  el.click();
}

/** React tracks input values itself: set through the native setter, then tell it. */
function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  el.focus({ preventScroll: true });
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** The fields around a button, as the user will review them on the approval card. */
function formAround(el: HTMLElement): Array<{ label: string; value: string }> {
  const scope = el.closest('form') ?? el.closest('[role="dialog"], [role="alertdialog"]');
  if (!scope) return [];
  const out: Array<{ label: string; value: string }> = [];
  scope.querySelectorAll<HTMLElement>(FIELDS).forEach((f) => {
    if (out.length >= 12 || !shown(f) || f.closest(IGNORE)) return;
    if (f instanceof HTMLInputElement && ['hidden', 'file', 'submit', 'button', 'reset', 'image'].includes(f.type)) return;
    let value = '';
    if (f instanceof HTMLInputElement && (f.type === 'checkbox' || f.type === 'radio')) {
      if (f.type === 'radio' && !f.checked) return;
      value = f.type === 'radio' ? translate('Selected') : f.checked ? translate('Yes') : translate('No');
    } else if (f instanceof HTMLInputElement && f.type === 'password') value = f.value ? '••••••' : '';
    else if (f instanceof HTMLSelectElement) value = clean(f.selectedOptions[0]?.textContent, 120);
    else value = clean((f as HTMLInputElement).value, 120);
    if (value) out.push({ label: nameOf(f) || '—', value });
  });
  return out;
}

function where(el: HTMLElement): string | null {
  const dialog = el.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  if (dialog) return dialogTitle(dialog) || null;
  return clean(document.querySelector('main h1')?.textContent, 120) || null;
}

export interface StepOutcome {
  ok: boolean;
  /** For the model, in English. */
  note: string;
  /** The user declined: the rest of the turn's steps are not run. */
  declined?: boolean;
}

const gone = (ref: string): StepOutcome => ({ ok: false, note: `${ref} is no longer on the screen; read the screen again` });

async function click(ref: string, approver: Approver): Promise<StepOutcome> {
  const el = byRef(ref);
  if (!el) return gone(ref);
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return { ok: false, note: `${ref} is disabled` };
  if (el instanceof HTMLAnchorElement) {
    const url = new URL(el.href, window.location.href);
    if (url.origin !== window.location.origin || el.target === '_blank' || el.hasAttribute('download')) return { ok: false, note: 'this link leaves the app; it was not opened' };
  }
  const name = nameOf(el) || ref;
  const asked = asksApproval(el);
  if (asked) {
    el.style.setProperty('box-shadow', '0 0 0 3px rgb(245 158 11)');
    let yes = false;
    try {
      yes = await approver({ kind: 'click', target: name, where: where(el), fields: formAround(el), element: el });
    } finally {
      el.style.removeProperty('box-shadow');
    }
    if (!yes) return { ok: false, note: `the user declined the click on "${name}"; nothing was sent`, declined: true };
    if (!el.isConnected) return gone(ref);
    if (guard) guard.approved = true;
  }
  flash(el);
  press(el);
  await settle();
  return { ok: true, note: asked ? `clicked "${name}" after the user's approval` : `clicked "${name}"` };
}

function fillOne(el: HTMLElement, value: string): string | null {
  if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return 'is disabled or read-only';
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const want = /^(true|yes|1|on|checked|oui|vrai)$/i.test(value.trim());
    if (el.checked !== want) press(el);
    return null;
  }
  if (el.getAttribute('role') === 'checkbox' || el.getAttribute('role') === 'switch') {
    const want = /^(true|yes|1|on|checked|oui|vrai)$/i.test(value.trim());
    if ((el.getAttribute('aria-checked') === 'true') !== want) press(el);
    return null;
  }
  if (el instanceof HTMLSelectElement) {
    const wanted = clean(value, 200).toLowerCase();
    const options = Array.from(el.options).filter((o) => !o.disabled);
    const exact = options.filter((o) => clean(o.textContent, 200).toLowerCase() === wanted || o.value.toLowerCase() === wanted);
    const loose = exact.length ? exact : options.filter((o) => clean(o.textContent, 200).toLowerCase().includes(wanted));
    if (loose.length !== 1) return loose.length ? `matches several options (${loose.slice(0, 5).map((o) => clean(o.textContent, 60)).join(', ')})` : 'has no such option';
    setValue(el, loose[0].value);
    return null;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement && el.type === 'password') return 'is a password field; the user types it';
    setValue(el, el instanceof HTMLTextAreaElement ? value : value.replace(/[\r\n]+/g, ' '));
    return null;
  }
  return 'is not a field';
}

async function fill(fields: Array<{ ref: string; value: string }>): Promise<StepOutcome> {
  const done: string[] = [];
  const problems: string[] = [];
  for (const f of fields) {
    const el = byRef(f.ref);
    if (!el) {
      problems.push(`${f.ref} is no longer on the screen`);
      continue;
    }
    const problem = fillOne(el, f.value);
    if (problem) problems.push(`${f.ref} ("${nameOf(el)}") ${problem}`);
    else {
      flash(el);
      done.push(`"${nameOf(el) || f.ref}"`);
    }
  }
  await settle();
  const note = [done.length ? `filled ${done.join(', ')}` : '', problems.join('; ')].filter(Boolean).join('; ');
  return { ok: problems.length === 0, note: note || 'nothing to fill' };
}

/** Carries out one step for the assistant. `navigate` is the router's (same tab, same shell). */
export async function runStep(step: AssistantUiStep, approver: Approver, navigate: (path: string) => void): Promise<StepOutcome> {
  if (guard) guard.approved = false;
  try {
    switch (step.kind) {
      case 'navigate':
        // The server only ever sends a page of its fixed list; still, nothing outside the dashboard.
        if (!/^\/dashboard(\/|$)/.test(step.path)) return { ok: false, note: 'that page is not part of the app' };
        navigate(step.path);
        await settle();
        return { ok: true, note: `opened ${step.label.en}` };
      case 'click':
        return await click(step.ref, approver);
      case 'fill':
        return await fill(step.fields);
      default:
        return { ok: false, note: 'unknown step' };
    }
  } finally {
    if (guard) guard.approved = false;
  }
}
