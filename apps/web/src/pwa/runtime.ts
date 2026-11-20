/**
 * The installable app's browser-side runtime: service-worker registration and
 * updates, "can this be installed / is it installed", and connectivity.
 *
 * NO IMPORT FROM api.ts — api.ts calls into this file (clearSession), and the
 * worker must register before anything else loads. Everything here is defensive:
 * a browser without service workers, a private window, an in-app webview all
 * simply report "not available" and the web app works as it always has.
 */
import { useSyncExternalStore } from 'react';

export type Platform = 'ios' | 'android' | 'desktop';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /** A new version has been downloaded and is waiting for the user's go-ahead. */
  updateReady: boolean;
  /** The browser offered an install prompt we can trigger from a button (Chrome/Edge, Android + desktop). */
  canPrompt: boolean;
  /** Running as an installed app (home screen / app window), not in a browser tab. */
  standalone: boolean;
  /** Installed during this visit (the tab is still a tab, but the offer must go). */
  justInstalled: boolean;
  online: boolean;
  /** A service worker controls or is registered for this page (push and offline need it). */
  workerReady: boolean;
}

function detectStandalone(): boolean {
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

let state: PwaState = {
  updateReady: false,
  canPrompt: false,
  standalone: typeof window !== 'undefined' ? detectStandalone() : false,
  justInstalled: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  workerReady: false,
};
const listeners = new Set<() => void>();
function set(patch: Partial<PwaState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** iPadOS reports itself as a Mac; the touch points give it away. */
export function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/**
 * On iOS/iPadOS "Add to Home Screen" lives in the browser's own share menu and
 * cannot be triggered by a page. An in-app browser (a link opened inside
 * Instagram, Facebook, Gmail…) has no such menu: the page must first be opened
 * in Safari.
 */
export function isInAppBrowser(): boolean {
  return /FBAN|FBAV|Instagram|Line\/|LinkedInApp|GSA\/|; wv\)/.test(navigator.userAgent);
}

export function isSafari(): boolean {
  const ua = navigator.userAgent;
  return /Safari\//.test(ua) && !/Chrome\/|Chromium\/|CriOS\/|FxiOS\/|EdgiOS\/|Edg\/|OPR\//.test(ua);
}

// ── install ──────────────────────────────────────────────────────────────────
let deferredPrompt: InstallPromptEvent | null = null;

/** Show the browser's own install dialog. Only ever called from a click. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const ev = deferredPrompt;
  if (!ev) return 'unavailable';
  deferredPrompt = null; // a prompt event can be used once
  set({ canPrompt: false });
  try {
    await ev.prompt();
    return (await ev.userChoice).outcome;
  } catch {
    return 'unavailable';
  }
}

const DISMISS_KEY = 'eduscola.pwa.installDismissedAt';
const DISMISS_DAYS = 60;

/** The person closed the install suggestion: do not raise it again for a while. The profile page keeps the action. */
export function dismissInstallHint(): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    /* private mode: the hint simply comes back next visit */
  }
}
export function installHintDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

// ── service worker ───────────────────────────────────────────────────────────
let registration: ServiceWorkerRegistration | null = null;
let reloadOnTakeover = false;

export function getRegistration(): ServiceWorkerRegistration | null {
  return registration;
}

/** The user accepted the update: let the waiting worker take over, then reload once. */
export function applyUpdate(): void {
  const waiting = registration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  reloadOnTakeover = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

function watch(reg: ServiceWorkerRegistration): void {
  const offer = (): void => {
    // `controller` set = this page was already served by a previous worker, so
    // the waiting one is an UPDATE (on a first visit there is nothing to announce).
    if (reg.waiting && navigator.serviceWorker.controller) set({ updateReady: true });
  };
  offer();
  reg.addEventListener('updatefound', () => {
    const installing = reg.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') offer();
    });
  });
}

/** Called once from main.tsx. Wires the listeners; registers the worker in production builds only. */
export function installPwa(): void {
  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));

  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep the browser's mini-infobar away: the app offers the install itself,
    // where and when the user can decide (and respects a dismissal).
    e.preventDefault();
    deferredPrompt = e as InstallPromptEvent;
    set({ canPrompt: true });
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    set({ canPrompt: false, justInstalled: true });
  });
  try {
    window.matchMedia('(display-mode: standalone)').addEventListener('change', () => set({ standalone: detectStandalone() }));
  } catch {
    /* old Safari: no addEventListener on MediaQueryList */
  }

  // The dev server serves no worker (and a worker would cache Vite's modules).
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Only after an update the user asked for. The first worker ever also
    // "takes control" (clients.claim) and must not reload the page under them.
    if (!reloadOnTakeover) return;
    reloadOnTakeover = false;
    window.location.reload();
  });

  const register = (): void => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        registration = reg;
        set({ workerReady: true });
        watch(reg);
        // A tab left open for days still learns about a deploy.
        const check = (): void => void reg.update().catch(() => undefined);
        window.setInterval(check, 60 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      })
      .catch(() => undefined); // no worker = the plain web app, which is fine
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

// ── push, the part that needs no server ──────────────────────────────────────
/** Which account turned notifications on in THIS browser, and with which subscription. */
const PUSH_OWNER_KEY = 'eduscola.push.owner';
const PUSH_ENDPOINT_KEY = 'eduscola.push.endpoint';

export function rememberPushOwner(owner: string, endpoint: string): void {
  try {
    localStorage.setItem(PUSH_OWNER_KEY, owner);
    localStorage.setItem(PUSH_ENDPOINT_KEY, endpoint);
  } catch {
    /* ignore */
  }
}
export function pushOwner(): { owner: string | null; endpoint: string | null } {
  try {
    return { owner: localStorage.getItem(PUSH_OWNER_KEY), endpoint: localStorage.getItem(PUSH_ENDPOINT_KEY) };
  } catch {
    return { owner: null, endpoint: null };
  }
}

/**
 * Stop this browser receiving pushes, without talking to the server. Runs
 * whenever a session ends (sign-out, expiry, forced sign-out), so the next
 * person to use the browser never receives the previous one's notifications.
 * The server-side row is removed by the sign-out call when it can be, and
 * otherwise the first time the push service answers "gone".
 */
export async function forgetPushOnThisBrowser(): Promise<void> {
  try {
    localStorage.removeItem(PUSH_OWNER_KEY);
    localStorage.removeItem(PUSH_ENDPOINT_KEY);
  } catch {
    /* ignore */
  }
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {
    /* nothing to forget */
  }
}
