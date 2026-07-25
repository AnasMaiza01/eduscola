/**
 * Campaign attribution for the public forms (cahier des charges §16 "suivi des
 * conversions").
 *
 * The trap this avoids: a visitor arrives on `/?utm_source=linkedin`, browses to
 * `/programs`, then submits from `/demo`. Reading the query string AT SUBMIT TIME
 * would attribute every one of those leads to "direct", because the parameters
 * were only ever on the LANDING url. So we snapshot them on first load and keep
 * them for the rest of the session.
 *
 * sessionStorage, not localStorage: attribution belongs to THIS visit. A
 * localStorage copy would still be crediting a campaign from three months ago.
 * First writer wins — a mid-session link with different parameters does not
 * overwrite the campaign that actually brought the visitor here.
 *
 * Storage is wrapped in try/catch throughout: Safari private mode and some
 * embedded webviews throw on access, and losing attribution must never take the
 * form down with it.
 */

const KEY = 'eduscola.utm';

export interface Utm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
}

const FIELDS: (keyof Utm)[] = ['source', 'medium', 'campaign', 'term', 'content'];
/** Matches the server-side cap in CreateLeadSchema; trimming here avoids a 400. */
const MAX = 200;

function parseFromLocation(search: string): Utm {
  const params = new URLSearchParams(search);
  const utm: Utm = {};
  for (const f of FIELDS) {
    const v = params.get(`utm_${f}`)?.trim();
    if (v) utm[f] = v.slice(0, MAX);
  }
  return utm;
}

/**
 * Snapshot the landing URL's utm_* parameters, once per session. Called from the
 * app entry point, before any route renders.
 */
export function captureUtm(search: string = window.location.search): void {
  try {
    if (sessionStorage.getItem(KEY)) return; // first writer wins
    const utm = parseFromLocation(search);
    if (Object.keys(utm).length === 0) return; // direct traffic — store nothing
    sessionStorage.setItem(KEY, JSON.stringify(utm));
  } catch {
    /* storage unavailable — attribution is best-effort */
  }
}

/** The campaign parameters this visit landed with, or `{}` for direct traffic. */
export function readUtm(): Utm {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const utm: Utm = {};
    for (const f of FIELDS) {
      const v = parsed[f];
      if (typeof v === 'string' && v) utm[f] = v.slice(0, MAX);
    }
    return utm;
  } catch {
    return {};
  }
}

/**
 * The path the form was submitted from, root-relative. The server rejects
 * anything else (CreateLeadSchema.pageUrl), so query and hash are dropped —
 * they can carry personal data and add nothing to a lead.
 */
export function currentPagePath(): string {
  const p = window.location.pathname;
  return p.startsWith('/') ? p.slice(0, MAX) : '/';
}
