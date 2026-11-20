import { z } from 'zod';

/**
 * Web Push (installable app, phase 5): what a browser hands the server when a
 * user turns notifications on, and what the server is willing to keep.
 *
 * THE ENDPOINT IS A URL THE SERVER WILL LATER POST TO, chosen by the client. It
 * is therefore restricted to the push services browsers actually use: anything
 * else would turn "subscribe" into a way of making the platform call an
 * arbitrary host (SSRF). A browser we have not listed fails closed — its users
 * simply cannot enable notifications until its service is added here.
 */
export const PUSH_SERVICE_HOSTS: readonly RegExp[] = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge (Android), Opera, Samsung Internet
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/, // Firefox
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge on Windows
  /^web\.push\.apple\.com$/, // Safari, and every browser on iOS/iPadOS
];

export function isAllowedPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  return PUSH_SERVICE_HOSTS.some((re) => re.test(url.hostname));
}

const base64url = (min: number, max: number) =>
  z.string().min(min).max(max).regex(/^[A-Za-z0-9_-]+$/, 'must be base64url');

export const PushSubscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(isAllowedPushEndpoint, 'unsupported push service'),
  keys: z.object({
    // An uncompressed P-256 point is 65 bytes → 87 base64url characters.
    p256dh: base64url(80, 100),
    // The authentication secret is 16 bytes → 22 characters.
    auth: base64url(16, 44),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

export const PushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

/** One of the caller's own devices, as listed back to them. Never the keys. */
export interface PushDevice {
  id: string;
  /** "Chrome on Android" — derived server-side from the User-Agent at subscribe time. */
  label: string;
  createdAt: string;
  lastSuccessAt: string | null;
}

/**
 * What a push carries. DELIBERATELY GENERIC: a notification is shown on a lock
 * screen and travels through a third party's push service, so it never contains
 * the title or text of the underlying event (a grade, a payment, a decision).
 * It says that something is waiting and where; the content is read after
 * sign-in. `tag` collapses repeats into one banner.
 */
export interface PushPayload {
  /** The school's name. */
  title: string;
  /** Omitted for ordinary notifications: the app words a generic sentence in the device's language. */
  body?: string;
  /** Root-relative path opened on click. */
  url: string;
  tag: string;
}

/** The event the notifications plugin emits for every row it writes. */
export const NOTIFICATION_CREATED_EVENT = 'notifications.notification.created';

/** Describe a browser well enough for a user to recognise their own device. */
export function describeUserAgent(ua: string | undefined | null): string {
  const s = String(ua ?? '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
