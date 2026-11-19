# Browser UI suite (Playwright)

Browser-level tests for the React SPA — they catch rendering/UI regressions the
48 backend e2e suites can't see, because they drive a real headless Chromium
against the real app.

```sh
npm run test:ui             # run everything (starts the whole stack itself)
npm run test:ui:headed      # watch it happen in a real browser window
npm run test:ui:debug       # step through with the Playwright inspector
npm run test:ui:report      # open the HTML report of the last run
npm run test:ui:typecheck   # typecheck the suite (Playwright itself does not)
```

Nothing else needs to be running: `playwright.config.ts` starts the backend, the
frontend and a mock Microsoft Graph, and stops them again. One run is ~2.5 min.

## Isolation — it cannot touch your demo data

| | Demo stack (PM2) | UI suite |
|---|---|---|
| Database | `eduscola2` | **`eduscola2_e2e_ui`** |
| Backend | port 4010 | port 4310 (`npm run dev:server`) |
| Frontend | port 5180 | port 5280 (vite) |
| Config | `.env` | **`.env.test`** |

They share no port, no database and no config file, so `npm run test:ui` is safe
to run while the demo is live. On top of that, `utils/seed.ts` refuses to wipe
anything that isn't the disposable test tenant.

The test database is created once (already done on this host):

```sh
su postgres -c "createdb -O eduscola2_user eduscola2_e2e_ui"
```

The platform migrates the empty database itself on first boot — no dump, no
fixtures to maintain.

## Idempotency

The `setup` project (`setup/seed.setup.ts`) runs before every test run and
rebuilds the world from nothing: drop the tenant schema + its control-plane
rows, register the tenant through the real API, then seed it. Re-running the
suite any number of times gives the same result; a half-finished run leaves
nothing behind that a later run trips over. Records created *by* tests carry a
unique suffix, so they can't collide either.

Because the suite shares one tenant, `workers: 1` — tests run sequentially.
Specs that mutate Teams state call `resetTeamsFixtureStates()` first, so no spec
depends on another spec's leftovers or on file ordering.

`registration.spec.ts` is the exception to all of this: it drives the real signup
wizard, so it **creates its own organization** rather than using the fixture
tenant, and drops it in `beforeEach` + `afterAll` via `dropTenant(code)` (same
refuse-to-touch-a-real-tenant guard as `wipe()`). A killed run leaves a stray
tenant that the next run's `beforeEach` clears before registering again.

## The seeded world

| | |
|---|---|
| tenant | `e2e_ui_tenant`, **enterprise** tier (unlocks portals / AI / ISO) |
| `admin@e2e.com` | Admin — Teams **active** |
| `teacher@e2e.com` | Teacher — Teams **failed** (gives the Retry button a subject) |
| `student@e2e.com` | Student — Teams **pending** |
| data | 3 teachers, 5 students, 2 courses, 2 classes + enrollments, grades, payments |

The teacher/student logins deliberately share their email with a teacher/student
*record*: the portals resolve identity by the JWT's email.

## No external services, ever

The browser runs with `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost`
— every host except the local stack fails to resolve. A run therefore behaves
identically with the internet unplugged, and the suite cannot silently start
depending on a CDN, Google Fonts, Azure AD or a live LLM.

* **Microsoft Graph** → `mocks/graph-mock.cjs`. Teams provisioning runs its real
  code path (token → create-or-adopt user → assignLicense) against the mock.
  `POST /__fail {"fail":true}` makes it return 500s, which is how a user is
  driven into the "failed" state.
* **AI (Claude / Mistral)** → both keys are blanked in `.env.test` and the answer is stubbed
  per-test with `page.route()`.
* **Mail** → `MAIL_ENABLED=false` (log-only).

## Layout

```
tests/
  e2e/         the specs — one file per user journey
  fixtures/    adminPage / teacherPage / studentPage (API login + seeded session)
  setup/       the wipe+seed setup project
  utils/       env (.env.test), api, seed, ui helpers
  mocks/       mock Microsoft Graph
```

## Writing a spec: two things that will bite you

The app's forms have **no `id`, `name`, `data-testid` or `htmlFor`**, so
`getByLabel()` resolves nothing and positional `nth()` is brittle (a date input
answers to the `textbox` role and silently shifts the indices). Use the helpers:

```ts
await fieldByLabel(modal, 'Room').fill('C303');        // label text → its control
await selectByText(fieldByLabel(modal, 'Teacher'), 'Nadia Teacher');
await closeOverlay(modal);   // modals close on a BACKDROP click; Escape does nothing
```

Modals render into a full-screen overlay, so unscoped
`getByRole('button', { name: 'Delete' })` also matches every row's delete icon —
always scope to `div.fixed.inset-0.z-50`.

Page tabs are **`role="tab"`, not buttons** (`components/ui/Tabs.tsx`), so a tab
is `getByRole('tab', { name: 'Salles' })` — `getByRole('button')` will not find
it. They are a vertical rail from `lg` up and a scrollable row below it; both
render the same element, so a spec never has to care which viewport it is on.
