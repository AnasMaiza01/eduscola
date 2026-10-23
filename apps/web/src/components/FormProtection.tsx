import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

/**
 * Client half of the public-form anti-spam (cahier des charges §6). The server
 * is the authority — apps/gateway/src/leads/anti-spam.service.ts — this only
 * supplies what it checks:
 *
 *   - a HONEYPOT field, hidden from humans and irresistible to naive bots;
 *   - a TIMER, so a form submitted faster than a person could read it is refused;
 *   - a Cloudflare TURNSTILE token, when a site key is configured.
 *
 * Two deliberate fail-open choices, both for the same reason — a lead-capture
 * form that silently rejects real prospects is a worse outcome than one that
 * lets some spam through, and that failure mode is invisible until sales asks
 * why the pipeline is empty:
 *   1. Turnstile is opt-in and absent by default; with no key the widget renders
 *      nothing and the honeypot, the timer and the server's per-IP quota still
 *      apply.
 *   2. The CLIENT never blocks submission on a missing token. If the widget
 *      fails to load, the visitor can still send. Enforcement lives server-side
 *      (TURNSTILE_REQUIRED), where a failure is at least legible in the response.
 *
 * >> ENABLING TURNSTILE ALSO NEEDS A CSP CHANGE. The widget loads a script from
 *    challenges.cloudflare.com and renders in an iframe, both of which the
 *    production policy blocks. Add to /etc/nginx/snippets/eduscola-security-headers.conf:
 *      script-src … https://challenges.cloudflare.com
 *      frame-src  https://challenges.cloudflare.com
 *    Without it the widget silently never appears. See the note in that file.
 */

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (t: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    // i18n-ignore: internal — caught below, the user sees the widget's own message
    s.onerror = () => reject(new Error('turnstile failed to load'));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export interface AntiSpamPayload {
  website: string;
  elapsedMs: number;
  turnstileToken?: string;
}

export interface AntiSpam {
  /** Spread into the request body. */
  payload: () => AntiSpamPayload;
  /** Bind to <HoneypotField {...antiSpam.honeypot} />. */
  honeypot: { value: string; onChange: (v: string) => void };
  /** Pass to <TurnstileWidget onToken={antiSpam.onToken} />. */
  onToken: (t: string | null) => void;
  /** Restart the timer and clear the token after a successful submit. */
  reset: () => void;
}

export function useAntiSpam(): AntiSpam {
  const startedAt = useRef(Date.now());
  const [website, setWebsite] = useState('');
  const [token, setToken] = useState<string | null>(null);

  const reset = useCallback(() => {
    startedAt.current = Date.now();
    setWebsite('');
    setToken(null);
  }, []);

  return {
    payload: () => ({
      website,
      elapsedMs: Date.now() - startedAt.current,
      ...(token ? { turnstileToken: token } : {}),
    }),
    honeypot: { value: website, onChange: setWebsite },
    onToken: setToken,
    reset,
  };
}

/**
 * The honeypot input. Positioned off-screen rather than `display:none` — some
 * bots skip hidden inputs, and this one is meant to be found. `tabIndex={-1}`,
 * `aria-hidden` and `autoComplete="off"` keep it away from humans, screen
 * readers and password managers.
 */
export function HoneypotField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div aria-hidden="true" className="absolute left-[-9999px] top-auto h-px w-px overflow-hidden">
      {/* Bait for bots, never seen by a person: not interface text. */}
      <label translate="no">
        Website
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    </div>
  );
}

/**
 * The Turnstile widget. Renders NOTHING when VITE_TURNSTILE_SITE_KEY is unset —
 * the default — so the forms are unaffected until it is configured.
 */
export function TurnstileWidget({ onToken }: { onToken: (t: string | null) => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  // Held in a ref so the effect below never re-runs (and never re-renders the
  // widget) just because the parent handed us a new closure.
  const cb = useRef(onToken);
  cb.current = onToken;

  useEffect(() => {
    if (!SITE_KEY || !ref.current) return;
    let widgetId: string | null = null;
    const el = ref.current;
    loadTurnstile()
      .then(() => {
        if (!window.turnstile) return;
        widgetId = window.turnstile.render(el, {
          sitekey: SITE_KEY,
          callback: (token) => cb.current(token),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => setFailed(true));
    return () => {
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, []);

  if (!SITE_KEY) return null;
  return (
    <div>
      <div ref={ref} />
      {failed && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {t('The verification widget could not load. You can still send the form.')}
        </p>
      )}
    </div>
  );
}
