import { analyticsAllowed, COOKIE_CONSENT_EVENT } from './cookie-consent';
import { readUtm, currentPagePath } from './utm';

/**
 * Site analytics client (cahier des charges §16).
 *
 * THE CONSENT GATE IS THE WHOLE DESIGN. The banner promises, in French, that no
 * audience measurement runs without the visitor's agreement. So `track()` is a
 * no-op until `analyticsAllowed()` is true, the queue is dropped on refusal, and
 * there is exactly one place — `send()` — that can reach the network. Anything
 * that wants measuring goes through track(); nothing else may call the endpoint.
 *
 * WHAT IS AND IS NOT SENT
 *  - The PATH, never the full URL: a query string can carry an email, a reset
 *    token or a search term, and none of that belongs in an analytics table.
 *  - The referring ORIGIN, never the referring URL, for the same reason.
 *  - A per-VISIT id from sessionStorage. Not a cookie, not stable between
 *    visits, and useless for following a person across days — which is the
 *    point. It is enough to count visitors and follow a funnel.
 *  - Language and country from `navigator`, never from geolocating an IP. The
 *    server stores no IP at all.
 *
 * Events are batched and flushed on a timer, on page hide, and when the queue
 * fills. `sendBeacon` is used on hide because a normal fetch is cancelled when
 * the page goes away — which is exactly when the most interesting event (the
 * form abandonment) happens.
 */

const BASE = import.meta.env.VITE_GATEWAY_URL ?? 'http://localhost:4010';
const VISIT_KEY = 'eduscola.visit';
const FLUSH_MS = 4000;
const MAX_BATCH = 30;

export type SiteEventName =
  | 'page_view'
  | 'cta_demo'
  | 'cta_login'
  | 'form_submit'
  | 'form_abandon'
  | 'resource_download'
  | 'video_play'
  | 'module_view';

interface QueuedEvent {
  event: SiteEventName;
  path?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  language?: string;
  country?: string;
  visitId?: string;
  meta?: Record<string, string>;
}

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;

/** A random id for THIS visit. Regenerated every session; never a cookie. */
function visitId(): string {
  try {
    let id = sessionStorage.getItem(VISIT_KEY);
    if (!id) {
      id = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 40);
      sessionStorage.setItem(VISIT_KEY, id);
    }
    return id;
  } catch {
    // Storage blocked → every event is its own "visit". Undercounts returning
    // page views rather than failing; a metric is not worth an exception.
    return 'anonymous';
  }
}

/** The referring ORIGIN only — never the path or query of the referrer. */
function referrerOrigin(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    const url = new URL(document.referrer);
    if (url.host === window.location.host) return undefined; // internal navigation
    return url.origin.slice(0, 200);
  } catch {
    return undefined;
  }
}

/**
 * «Langue et pays du visiteur» from the browser's own locale. `fr-TN` yields
 * language `fr` and country `TN`. A locale with no region (plain `fr`) yields no
 * country — guessing one would be worse than leaving it blank.
 */
function locale(): { language?: string; country?: string } {
  try {
    const tag = navigator.language || '';
    const [language, region] = tag.split('-');
    return {
      language: language ? language.toLowerCase().slice(0, 8) : undefined,
      country: region ? region.toUpperCase().slice(0, 8) : undefined,
    };
  } catch {
    return {};
  }
}

function schedule(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, FLUSH_MS);
}

/** The ONLY function that talks to the network. */
function send(batch: QueuedEvent[], beacon: boolean): void {
  if (batch.length === 0 || !analyticsAllowed()) return;
  const body = JSON.stringify({ events: batch });
  const url = `${BASE}/public/events`;
  try {
    if (beacon && navigator.sendBeacon) {
      // Beacon survives the page going away, which a fetch does not — and the
      // page going away IS the form-abandonment signal.
      navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      return;
    }
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* analytics must never break the page */
  }
}

export function flush(beacon = false): void {
  if (queue.length === 0) return;
  const batch = queue.slice(0, MAX_BATCH);
  queue = queue.slice(MAX_BATCH);
  send(batch, beacon);
  if (queue.length > 0) schedule();
}

/** Record an event. Silently does nothing until the visitor has consented. */
export function track(event: SiteEventName, meta?: Record<string, string>): void {
  if (!analyticsAllowed()) return;
  const utm = readUtm();
  queue.push({
    event,
    path: currentPagePath(),
    referrer: referrerOrigin(),
    utmSource: utm.source,
    utmMedium: utm.medium,
    utmCampaign: utm.campaign,
    ...locale(),
    visitId: visitId(),
    ...(meta ? { meta } : {}),
  });
  if (queue.length >= MAX_BATCH) flush();
  else schedule();
}

/** §16 «Consultation des pages modules» + the page views every metric needs. */
export function trackPageView(path: string): void {
  track('page_view');
  if (path === '/modules') track('module_view');
}

/**
 * Install the listeners that catch the events no component can raise for itself.
 *
 * The CTA clicks are captured DELEGATED on the document rather than wired into
 * each button: those links live in four different layouts, and a per-button
 * handler is a per-button chance to forget one — which shows up as a
 * conversion-rate mystery rather than as an error.
 */
export function installAnalytics(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  document.addEventListener(
    'click',
    (e) => {
      if (!analyticsAllowed()) return;
      const el = (e.target as HTMLElement | null)?.closest('a,button');
      if (!el) return;
      const href = el.getAttribute('href') ?? '';
      const label = (el.textContent ?? '').trim().slice(0, 80);

      if (href.startsWith('/demo')) track('cta_demo', { label });
      else if (href.startsWith('/acceder') || href.startsWith('/login')) track('cta_login', { label });
      // «Téléchargement d'une ressource» — any link to a downloadable file.
      else if (/\.(pdf|docx?|pptx?|xlsx?|zip)$/i.test(href) || el.hasAttribute('download')) {
        track('resource_download', { file: href.slice(0, 200), label });
      }
    },
    { capture: true },
  );

  // «Lecture d'une vidéo», for any <video> on the site.
  document.addEventListener('play', (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.tagName === 'VIDEO') track('video_play', { src: (t as HTMLVideoElement).currentSrc.slice(0, 200) });
  }, { capture: true });

  // Flush on the way out. `visibilitychange` fires on mobile where `unload`
  // does not, so it is the one that actually catches a phone user leaving.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true);
  });
  window.addEventListener('pagehide', () => flush(true));

  // A refusal must take effect immediately, not on the next page load: drop
  // anything queued and stop.
  window.addEventListener(COOKIE_CONSENT_EVENT, () => {
    if (!analyticsAllowed()) queue = [];
  });
}

/**
 * Track a form's lifecycle for §16's «Abandon d'un formulaire».
 *
 * Abandonment is only meaningful once someone has actually ENGAGED — a visitor
 * who scrolls past a contact form has not abandoned it. So the hook counts an
 * abandonment when the form was touched, never submitted, and the page went
 * away. Returns the two callbacks a form needs.
 */
export function formTracker(form: string): {
  onEngage: () => void;
  onSubmit: () => void;
  dispose: () => void;
} {
  let engaged = false;
  let submitted = false;

  const report = () => {
    if (engaged && !submitted) {
      track('form_abandon', { form });
      // Only ever once per form instance, or a user tabbing between windows
      // would generate an abandonment per switch.
      engaged = false;
      flush(true);
    }
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') report();
  };

  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', report);

  return {
    onEngage: () => {
      engaged = true;
    },
    onSubmit: () => {
      submitted = true;
      track('form_submit', { form });
    },
    dispose: () => {
      // Unmounting without submitting is also an abandonment: the visitor
      // navigated away inside the SPA, which never fires pagehide.
      report();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', report);
    },
  };
}
