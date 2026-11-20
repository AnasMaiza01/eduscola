# Performance pass — 2026-11-20

Measured, not estimated, unless marked otherwise. Benchmarks ran on the DEV database
against a SYNTHETIC tenant (`perfbench`: 2 000 students, 200 teachers, 40 classes of 50)
— never on school data. Prod evidence below is read-only (table statistics, access log).

Reproduce: `npm run bench:scope` (`-- --trace` prints every bus call of one request;
`-- --drop` removes the synthetic tenant).

## Evidence from prod (read-only)

- `pg_stat_user_tables`, iteam_university current year (`_y7`): `students__student`
  and `students__enrollment` had **~86 600 sequential scans each, ~100 M rows read**
  — one full read per Student request (ScopeService) on a 1 150-row table.
- No request timing in prod: `PROMETHEUS_ENABLED=false`, nginx log format has no
  `$request_time`, no `pg_stat_statements`. Recommended below.
- One DB round trip on this host: **0.77 ms** (`SELECT 1`, measured). Every bus request
  made ~6 of them before any real work.

## Bottlenecks, ranked

| # | Bottleneck | Evidence |
|---|---|---|
| 1 | `classes.list` resolved each class's teacher (and course) name with one bus request per distinct id | trace: 20 sequential `teachers.getById`, 143–279 ms of a 230–380 ms request |
| 2 | ScopeService loaded the whole `students.list` (2 000 rows + enrolment join) / `teachers.list` to find the caller by e-mail, on every Student/Teacher request | trace: 49.5 ms; prod seq-scan counters above |
| 3 | Per bus request: uncached `plugin_installations` check (3 round trips) + 3 round trips per tenant query (set_config, verify, query) | 3–15 ms for a one-row `getById` |
| 4 | FeatureGuard's role lookup counts the role's members (`user_tenants` seq scan, 2 163 rows for Student) on every non-Admin request | prod `EXPLAIN ANALYZE`: 1.2 ms plan + 1.2 ms exec, plus round trips |
| 5 | Scoped `GET /students` fetched the whole school, then filtered to the caller's own rows | 2 000 rows read and serialized for a one-row answer |
| 6 | Teacher/parent scope: one roster / subject lookup per class, strictly sequential | trace |
| 7 | Front end: every app route (`/login`, `/dashboard/…`, a school subdomain's root) is served the PRERENDERED landing page, which modulepreloads the landing chunk + ~45 icon chunks | deployed `index.html`; ~80 KB gz (landing 51 KB + StructuredData 6.5 KB + bundle-mjs 6.7 KB + icons) |

## Changes

| Change | Files |
|---|---|
| Batched name resolution in `classes.list` / `resolveMany` (existing `resolveNames`, one list call per plugin, both plugins in parallel) | `plugins/classes/src/index.ts` |
| `students.findByEmail` / `teachers.findByEmail` RPCs (same routing, join and ORDER BY as `list`, so the same first match); ScopeService uses them, with the old list-and-search path as fallback for an older core | `plugins/students/src/index.ts`, `plugins/teachers/src/index.ts`, `apps/gateway/src/scope/scope.service.ts` |
| Independent scope reads run concurrently (teacher's three authority sources; per-class rosters / subjects and per-child classes at most 4 in flight) | `apps/gateway/src/scope/scope.service.ts` |
| `isEnabled` cached in the tenant cache (15 s TTL), flushed by every installation status write | `apps/core/src/control-plane/control-plane.repo.ts`, `apps/core/src/cache/cache.service.ts` |
| Tenant cache: per-tenant generation so a read that raced an invalidation never stores the stale value (fixes a latent race for every cached key) | `apps/core/src/cache/cache.service.ts` |
| Verified session `search_path` remembered per pooled connection on the two autocommit paths (`controlQuery`, `tenantQueryForTenant`); forgotten by any other path setter and around raw clients | `apps/core/src/database/database.service.ts` |
| `getRolePermissions` RPC: permissions only, no member count, cached and flushed by every role write; FeatureGuard uses it (falls back to `getRoleByName`) | repo, `control-plane.rpc.ts` (operations 87 → 88), `core-client.service.ts`, `feature.guard.ts` |
| Scoped `GET /students` asks the plugin for the caller's own ids (`ids` filter on `students.list`); the gateway still filters the answer | `plugins/students/src/index.ts`, `apps/gateway/src/students/students.controller.ts` |
| `deploy.sh` keeps Vite's plain shell as `app.html`; `scripts/nginx-spa-shell.sh` (NOT applied — prod infra) serves it for app routes, falling back to `index.html` while absent | `deploy.sh`, `scripts/nginx-spa-shell.sh` |

## Before / after (synthetic tenant, 200 sequential requests after 15 warm-up, then 200 at concurrency 10)

| Scenario | p50 before | p50 after | p95 before | p95 after | p99 before | p99 after | req/s @10 before | after |
|---|---|---|---|---|---|---|---|---|
| Student `GET /classes` | 179.5 ms | 27.3 ms | 338.0 | 42.3 | 476.2 | 49.8 | 18 | 84 |
| Student `GET /students` | 103.2 | 20.0 | 169.1 | 35.1 | 237.2 | 42.2 | 19 | 123 |
| Teacher `GET /classes` | 200.7 | 28.3 | 347.4 | 61.9 | 423.2 | 171.0 | 19 | 66 |
| Teacher `GET /students` | 107.6 | 26.8 | 158.4 | 55.2 | 214.0 | 76.8 | 24 | 78 |
| Admin `GET /classes` (unscoped) | 145.8 | 13.9 | 337.1 | 25.0 | 766.0 | 33.1 | 33 | 109 |

Response bodies are byte-identical before and after (419 / 451 / 827 / 43 490 / 16 359
bytes). Shared VPS: absolute numbers are noisy run to run; the ratios are stable.

Bus calls for one request (trace): Student `GET /classes` 28 → 9, Teacher 34 → 14, Admin 23 → 4.

## Front end (deployed bundle, measured from /var/www/eduscola.net)

- Entry chunk 109 KB gz + CSS 19 KB gz; the landing preloads above are the avoidable part
  for app users (fixed by the app shell once nginx is switched).
- Heavy chunks are already lazy: three.js scene 220 KB gz (marketing only), Recharts
  98 KB gz, html2canvas 47 KB gz, InternshipsPage 81 KB gz.
- Static assets: `immutable`, 30 days; HTML `no-store`; gzip on; HTTP/2 on.

## Remaining, recommended next

1. Turn on request timing in prod: `$request_time $upstream_response_time` in the nginx
   log format (cheapest), or `PROMETHEUS_ENABLED=true`; and `pg_stat_statements`.
   Without them prod p50/p95 cannot be measured.
2. Scolarité list ↔ student record round trips (prod access log): returning to the list
   reloads both student lists (57 KB gz), cohorts, programmes and classes every time.
   A page-level cache would need a pattern this codebase does not have yet (no React Query).
3. `students.list` without filters still reads every row with the enrolment join; the
   Scolarité list needs it, but server-side pagination would bound it.
4. Plugin `list` callers inside plugins (e.g. `resolveNames` fetching every teacher to
   name 20) would be cheaper with id-filtered `statsMeta`-style lookups.

## Verification

Gates: `npm run build`, `npm run boundaries`, `npm run test:deploy-preflight` (20/20),
`bash -n` on `deploy.sh` and the nginx script; the patched vhost passes `nginx -t`
on a COPY of the nginx tree (the live config is untouched).

e2e, all green: scoping, rbac, rbac-data, cache, students, teachers, classes,
teacher-portal, memberships, subscription, year-routing, year-schemas, tenant-deletion,
internships-pfe-tenants (disables a plugin and expects an immediate 404 — exercises the
`isEnabled` cache invalidation), internships-pfe, messages, academic-year, portal-dashboards.

Pre-existing failures, identical on the code WITHOUT these changes (checked with
`git stash`): rbac-complete (36, its seed step fails), student-portal (2: portal grades
are `publishedOnly` and the suite never publishes), parent-portal (crash on the same
unpublished grades). Not touched here.

Tenant isolation: the session-path cache keys on the full validated path (tenant +
year schema), is read only by the two autocommit paths that own the connection from
checkout to release, and is cleared by every other path setter and around raw clients;
the scoping / memberships / year-routing / tenant-deletion suites cover cross-tenant and
cross-year reads.
