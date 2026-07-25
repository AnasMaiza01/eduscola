/**
 * Cookie / local-storage consent (cahier des charges §11 "bandeau cookies").
 *
 * WHAT "RESPECTING THE CHOICE" ACTUALLY MEANS HERE
 * ------------------------------------------------
 * A banner whose "Refuser" button does nothing but hide the banner is theatre,
 * and it is the most common way this requirement is faked. So the refusal has
 * to gate something real.
 *
 * Today the site sets no advertising cookie and loads no third-party tracker —
 * the only client storage is strictly necessary (the language choice, the
 * session token after sign-in, this very preference) or session-scoped campaign
 * attribution. There is therefore nothing yet for a refusal to switch off, and
 * saying otherwise on the privacy page would be the same kind of fiction.
 *
 * What this module does instead is make the choice BINDING IN ADVANCE:
 * `analyticsAllowed()` is the single gate every future measurement script must
 * pass through, and it returns false unless the visitor has explicitly accepted.
 * Default-deny, so audience measurement cannot be added later without honouring
 * a refusal that is already on record — the failure mode is a missing metric,
 * never an unconsented tracker.
 *
 * `readUtm`'s sessionStorage entry is deliberately NOT gated: it is scoped to
 * the visit, carries no personal data, and exists only to attribute a form the
 * visitor chooses to submit.
 */

export const COOKIE_CONSENT_KEY = 'eduscola.cookie-consent';

export type CookieConsent = 'accepted' | 'refused';

/** Fired whenever the stored preference changes, so the banner can react. */
export const COOKIE_CONSENT_EVENT = 'eduscola:cookie-consent';

export function readCookieConsent(): CookieConsent | null {
  try {
    const v = localStorage.getItem(COOKIE_CONSENT_KEY);
    return v === 'accepted' || v === 'refused' ? v : null;
  } catch {
    // Storage blocked (private mode, embedded webview). Treated as "not asked":
    // the banner shows each visit, which is the conservative outcome.
    return null;
  }
}

export function setCookieConsent(value: CookieConsent): void {
  try {
    localStorage.setItem(COOKIE_CONSENT_KEY, value);
  } catch {
    /* storage unavailable — the choice still applies for this page view */
  }
  window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: value }));
}

/** Clear the choice and bring the banner back (used from the privacy page). */
export function resetCookieConsent(): void {
  try {
    localStorage.removeItem(COOKIE_CONSENT_KEY);
  } catch {
    /* nothing to clear */
  }
  window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: null }));
}

/**
 * THE gate for any non-essential measurement. Default-deny: silence is not
 * consent, so an unanswered banner returns false.
 *
 * Every analytics integration added later must be wrapped in this — see the
 * module header for why.
 */
export function analyticsAllowed(): boolean {
  return readCookieConsent() === 'accepted';
}
