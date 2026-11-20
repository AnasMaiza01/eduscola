# Installable app (PWA)

EduScola is one web application, built once, installed per school. No store, no
native wrapper, no per-school build. This document is the reference for how it
works, what is deliberately NOT done, and what has and has not been verified.

Code map: `packages/contracts/src/{pwa,push}.ts` · gateway
`branding/public-branding.controller.ts` (manifest, icons) and `push/push.controller.ts`
· core `branding/app-icons.ts`, `push/{webpush,push.service}.ts` · web
`apps/web/sw.template.js`, `src/pwa/{runtime,push}.ts`,
`src/components/{AppStatus,AppInstallCard}.tsx`, `public/offline.{html,js}` ·
tests `npm run e2e:pwa`, `npm run test:pwa:browser`.

## 1. Identity: one school = one origin = one app

A browser identifies an installed app by its ORIGIN and manifest `id`. Each school
already has its own host (`{slug}.eduscola.net`), so each school is its own app,
with its own icon, name, Cache Storage and push subscription. Nothing is shared
between two schools' installed apps on the same phone.

| Manifest field | Value |
| --- | --- |
| `id`, `scope` | `/` (resolved against the school's origin; never change `id`) |
| `start_url` | `/dashboard?source=pwa` (signed-out → the school's sign-in page) |
| `name` / `short_name` | the school's name / a ≤12-character form of it |
| `description`, `lang` | generated from the name, `fr` |
| `display`, `display_override` | `standalone`, then `minimal-ui` |
| `theme_color`, `background_color` | the school's primary colour; light/dark background of its theme |
| `icons` | 192/512 `any` + 192/512 `maskable`, drawn from the logo, versioned URLs |
| `shortcuts` | Dashboard, Messages |

**Resolution.** `index.html` links one static URL, `/api/tenants/manifest.webmanifest`.
The gateway resolves the school from the request's `Host` (as proxied by nginx) —
never from a query parameter, a body or a stored preference. An unknown host or
the apex gets EduScola's own manifest; it never gets another school's.

**Caching.** `Cache-Control: private, no-cache` + `Vary: Host, X-Forwarded-Host`:
no shared cache may keep a manifest, and the body is revalidated every time. Icon
URLs carry a fingerprint of (logo, colour, initials, generator version), so they
are immutable and change when the branding does.

**Branding.** A tenant Admin changes the logo and colours in the existing
Settings → Branding screen; uploads go through the existing validation (image data
URI, size cap). Icons are generated server-side with `sharp` (padded, maskable
safe zone, opaque Apple icon). With no logo: a tile with the school's initials.
With `sharp` absent or a logo that cannot be decoded: the static EduScola icons —
the app stays installable.

**Limits.** Custom domains are not supported by the platform today
(`{slug}.eduscola.net` only); when they are, the canonical install URL must be
ONE host per school, because the same school on two hosts would be two apps. A
school reached on the apex (`www.eduscola.net`, signed in there) installs as
"EduScola", not as the school: install from the school's own address.

## 2. Installing

There is no install wall. A dismissible one-line suggestion appears in the
dashboard (not again for 60 days once closed), and Profile → Application always
has the action or the steps. Installing changes how the app opens — same account,
same permissions, nothing more.

- **Android (Chrome, Edge, Samsung Internet).** "Install" button (the browser's
  own dialog). Or browser menu → *Install app* / *Add to Home screen*.
- **iPhone / iPad.** A page cannot trigger it. Share button → *Add to Home
  Screen* → *Add*. Works in Safari, and in Chrome/Edge/Firefox on iOS 16.4+.
  Not possible from an in-app browser (a link opened inside another app): open
  the page in Safari first — the app detects this and says so.
- **Windows, Linux, ChromeOS (Chrome, Edge).** Install icon in the address bar,
  or the "Install" button.
- **macOS.** Chrome/Edge as above. Safari 17+: File → *Add to Dock*.
- **Firefox on desktop** cannot install web apps; the site works in a tab.

## 3. Service worker and offline

Hand-written (`sw.template.js`, ~150 lines, no library); the build stamps a build
id so every deploy is a new worker.

| Request | Behaviour |
| --- | --- |
| Navigation (the HTML) | network only; offline → the offline page. **Never cached.** |
| `/assets/*` (content-hashed) | cache first |
| `/fonts`, `/brand`, `/pwa` | cached, refreshed in the background |
| `/api/*`, cross-origin, non-GET | untouched by the worker — never cached |

So Cache Storage holds public static files only: no record, no grade, no document,
no token. That is also why there is nothing to purge at sign-out.

**Offline.** The app is an online ERP. Offline, the user gets an explicit page
("Vous êtes hors ligne"), which reloads by itself when the network returns; inside
the app a banner says nothing can be loaded or saved. Nothing is queued and
nothing pretends to have been saved. Offline drafts / background sync were
considered and NOT built: replaying writes against attendance, grades or payments
after the fact needs per-module conflict rules that do not exist.

**Updates.** A new worker installs and waits. The app shows "A new version is
available — Refresh now / Later"; it takes over on the user's click (one reload)
or when every window of the app is closed. Old caches are deleted on activation.
Open tabs check for an update hourly and when they regain focus.

**Deployment requirement.** `/sw.js` must be served `no-cache` — see
`deploy/nginx-pwa.conf`; `./deploy.sh` fails if it is not.

## 4. Push notifications

Off unless `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` are set for the
core process (`node scripts/generate-vapid-keys.mjs`, once — replacing the pair
invalidates every device).

```
plugin writes an in-app notification ──► notifications.notification.created (outbox, same commit)
        core PushService ──► devices of that e-mail IN THAT SCHOOL (membership-joined)
                         ──► encrypt (RFC 8291) + VAPID (RFC 8292) ──► browser's push service
        service worker ──► "‹School› — You have a new notification." ──► click opens the page
```

- **No new business logic.** Every existing in-app notification becomes a push;
  nothing else does.
- **Generic payload.** School name, a root-relative link, a tag. Never the
  notification's title or text: a push crosses a third party and shows on a lock
  screen. The sentence is worded on the device.
- **Storage.** `control_plane.push_subscriptions` (tenant + user, both cascading;
  unique endpoint). Several devices per person. A device that answers 404/410 is
  deleted; so is one that fails 8 times running.
- **Ownership.** `/push/*` reads the user and the school from the session only,
  and core re-checks the membership. There is no route that names another user.
- **Endpoints are allow-listed** (FCM, Mozilla, WNS, Apple), https only, no
  redirects followed: "subscribe" cannot be used to make the server call an
  arbitrary host.
- **Permission** is requested by the "Turn on" button in Profile → Application,
  and nowhere else.
- **Sign-out / account change.** Sign-out deletes the device server-side and
  unsubscribes the browser. A session that merely expires unsubscribes the browser
  too; if someone else then signs in, a leftover subscription is dropped, not
  inherited.
- **iOS / iPadOS.** Web Push exists only for a web app added to the Home Screen,
  on iOS 16.4 or later; in a Safari tab the Push API is absent. The app explains
  this instead of showing a dead button.
- **No preferences per category yet**: on or off per device.

## 5. What was verified, and how

| | How | Status |
| --- | --- | --- |
| Manifest, icons, headers, tenant isolation | `e2e:pwa` (HTTP) | automated |
| Push API: ownership, isolation, allow-list, expiry | `e2e:pwa` | automated |
| Encryption + VAPID | `e2e:pwa` decrypts with the browser's keys, verifies the JWT | automated, **against a stand-in push service** |
| Worker: scope, cache contents, offline page, update | `test:pwa:browser` | automated, **headless desktop Chromium only** |
| Install prompt, installed window, real push on Android/desktop | — | **not tested** |
| iPhone / iPad install, standalone, push | — | **not tested** (needs a device) |
| Safari, Firefox, Edge | — | **not tested** |
| Lighthouse installability on the deployed site | — | to run after deploy |

Before telling schools about it: run the device checks on a demo school, never a
real one.
