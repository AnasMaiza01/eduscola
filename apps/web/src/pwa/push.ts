/**
 * Push notifications, browser side. Permission is requested in exactly one
 * place — enablePush(), called from a button the user pressed — never on load.
 */
import { apiPushConfig, apiPushSubscribe, apiPushUnsubscribe, loadUser } from '../api';
import { forgetPushOnThisBrowser, pushOwner, rememberPushOwner } from './runtime';

export type PushAvailability =
  | 'ready' // can be turned on here
  | 'unsupported' // this browser has no Push API
  | 'needs-install' // iOS/iPadOS: only an app added to the Home Screen may receive pushes
  | 'no-worker' // development build, or the worker could not register
  | 'disabled' // the platform has no push keys configured
  | 'blocked'; // the user refused notifications in the browser's settings

/** `{school}:{user}` — an account is a different recipient in each school. */
function me(): string | null {
  const u = loadUser();
  return u ? `${u.tenantId}:${u.userId}` : null;
}

function keyBytes(base64url: string): ArrayBuffer {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer as ArrayBuffer;
}

async function worker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration('/')) ?? null;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  try {
    return (await (await worker())?.pushManager?.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export async function pushAvailability(standalone: boolean, platform: 'ios' | 'android' | 'desktop'): Promise<{
  availability: PushAvailability;
  publicKey: string | null;
}> {
  const none = (availability: PushAvailability) => ({ availability, publicKey: null });
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
    // Safari on iPhone/iPad exposes the Push API only inside an installed web app.
    return none(platform === 'ios' && !standalone ? 'needs-install' : 'unsupported');
  }
  if (!(await worker())) return none('no-worker');
  const config = await apiPushConfig();
  if (!config.enabled || !config.publicKey) return none('disabled');
  if (Notification.permission === 'denied') return none('blocked');
  return { availability: 'ready', publicKey: config.publicKey };
}

/** Is THIS browser subscribed for THE SIGNED-IN account? */
export async function pushIsOn(): Promise<boolean> {
  const sub = await currentSubscription();
  return !!sub && Notification.permission === 'granted' && pushOwner().owner === me();
}

/** Ask for permission (the browser's own dialog) and register this device. From a click only. */
export async function enablePush(publicKey: string): Promise<'on' | 'refused'> {
  const owner = me();
  const reg = await worker();
  // i18n-ignore: unreachable from the interface (the button only shows when availability is 'ready')
  if (!owner || !reg) throw new Error('unavailable');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'refused';
  // A subscription made with another key (keys rotated) cannot be reused.
  const existing = await reg.pushManager.getSubscription();
  if (existing) await existing.unsubscribe().catch(() => undefined);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  try {
    await apiPushSubscribe(sub.toJSON());
  } catch (err) {
    await sub.unsubscribe().catch(() => undefined); // never a device the server does not know
    throw err;
  }
  rememberPushOwner(owner, sub.endpoint);
  return 'on';
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  const endpoint = sub?.endpoint ?? pushOwner().endpoint;
  if (endpoint) await apiPushUnsubscribe({ endpoint });
  await forgetPushOnThisBrowser();
}

/** Sign-out: detach the device server-side with the session that is being closed. The browser side is clearSession's. */
export async function releasePushOnSignOut(headers: Record<string, string>): Promise<void> {
  const { endpoint } = pushOwner(); // read synchronously, before clearSession wipes it
  if (endpoint) await apiPushUnsubscribe({ endpoint }, headers);
}

/**
 * On opening the app signed in. Two repairs, no prompt:
 *  - the subscription in this browser belongs to ANOTHER account (its session
 *    expired here and someone else signed in): drop it — the newcomer never
 *    asked for notifications, and must not receive the other person's;
 *  - it is ours but the browser rotated it: tell the server the new endpoint.
 */
export async function syncPush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const owner = me();
  const known = pushOwner();
  if (!owner || known.owner !== owner) {
    await forgetPushOnThisBrowser();
    return;
  }
  if (known.endpoint !== sub.endpoint && Notification.permission === 'granted') {
    try {
      await apiPushSubscribe(sub.toJSON());
      rememberPushOwner(owner, sub.endpoint);
    } catch {
      /* retried on the next visit */
    }
  }
}
