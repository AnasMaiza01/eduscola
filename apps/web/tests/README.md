# Web tests

| Command | What | Where |
|---|---|---|
| `npm run test:fast` | everything without a server, database or browser: the two below, script tests, offers parity | |
| `npm run test:unit` | business rules (Vitest) | `*.test.ts` next to the code |
| `npm run test:component` | the real apps in happy-dom, HTTP mocked by MSW at the gateway's edge | `component/` |
| `npm run test:integration` | gateway + core + real PostgreSQL over HTTP, one database per suite | `apps/server/src/*.e2e.ts` |
| `npm run test:e2e` | real Chromium against the whole stack | `e2e/` |
| `npm run test:all` | fast, then integration, then e2e | |

Arguments: `test:integration -- --only e2e:grades,e2e:exams --jobs 4`, `test:e2e -- rooms --headed`, `npx vitest --project component`.
`npm run test:ui:report` opens the last browser report, `npm run test:ui:typecheck` typechecks this folder.

**Where a test goes.** A rule: unit. What a screen shows for a given answer, role or plan: component. What the server
answers, stores or refuses (authorization, tenancy, payments, marks): integration, never a mock. `e2e/` is for journeys that
cross the browser and the server, and for what only a browser has: layout, screenshots, downloads, navigation.
A component test must not be the only proof that something is refused.

## Isolation of the browser suite

`scripts/e2e.mjs` starts a throwaway PostgreSQL (Docker, or the server in `TEST_PG_URL`), builds both apps (or reuses the build of
the same sources, `test-results/web-builds`), then runs Playwright shards side by side. Each shard has its own database, backend, free
ports and seeded school. Configuration comes from `.env.test`, never `.env`. `utils/seed.ts` refuses to wipe anything that is not the test
school.

## Idempotency

The `setup` project (`setup/seed.setup.ts`) runs before every test run and
rebuilds the world from nothing: drop the tenant schema + its control-plane
rows, register the tenant through the real API, then seed it. Re-running the
suite any number of times gives the same result; a half-finished run leaves
nothing behind that a later run trips over. Records created *by* tests carry a
unique suffix, so they can't collide either.

Specs of a shard share one tenant, so they run sequentially (`workers: 1`); shards share nothing.
Specs that mutate Teams state call `resetTeamsFixtureStates()` first, so no spec
depends on another spec's leftovers or on file ordering.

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
* **AI (Claude)** → the key is blanked in `.env.test` and the answer is stubbed
  per-test with `page.route()`.
* **Mail** → `MAIL_ENABLED=false` (log-only).

## Layout

```
tests/
  component/   Vitest + Testing Library + MSW
  e2e/         the specs — one file per user journey
  fixtures/    adminPage / teacherPage / studentPage (one API login per account and worker)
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
