# Schema per academic year

Status: **built and tested.** *(Checked 2026-10-27: prod runs with `YEAR_SCHEMAS=true` and dev with it unset. On prod `iteam_university` behaves as a split tenant — an unscoped `GET /classes` returns the ACTIVE year's 28 classes, while `GET /classes?academicYearId=<2024/2025>` returns a different 61-row set with zero ids in common. That is the intended "a request names its year" semantics below, not a bug: compare per-year counts, never an unscoped count against a scoped one.)* The original note follows: ~~NOT activated anywhere~~ is no longer true for prod. Everything is off by default (`YEAR_SCHEMAS` unset and no tenant has `tenant_year_schemas` rows), so a deploy changes nothing until a tenant is split. Suites: `e2e:table-placement` (5), `e2e:year-routing` (23), `e2e:year-schemas` (28), `e2e:year-plugins` (17), `e2e:year-split` (20). Nothing here is live; every phase ships behind `YEAR_SCHEMAS` (default off) and prod is not touched until a deploy is requested. Motivation: `docs/architecture/academic-year-audit.md` (the year is a column every plugin, route and page filters on its own).

## Goal
Each academic year behaves like its own database. A request for year X physically cannot see year Y's per-year rows, and creates land in the right year without plugin code remembering to say so.

## Layout
| Schema | Name | Holds |
|---|---|---|
| base | `t_<tenant>` (unchanged) | SHARED tables, one copy for all years |
| year | `t_<tenant>_y<yearId>` | PER-YEAR tables, one copy per academic year |

Every tenant query runs with `search_path = "<year>", "<base>"` (inside a transaction also `"control_plane"`), so plugin SQL keeps using unqualified names. The `tenant_year_schemas` control-plane table is the authority for which year schemas exist; names are never parsed back into ids.

## Placement
`packages/contracts/src/table-placement.ts` is the single source (`YEAR_TABLES`, `SHARED_TABLES`, `tablePlacement()`); `npm run e2e:table-placement` fails if a table in `prisma/tenant/schema.prisma` has no placement or if a foreign key points from a shared table to a per-year one.

Decided (2026-10-23): programmes, modules, courses and fee templates are **shared** (optional "valid in years" list kept). `parents__student_parent`, `documents__student_document` and `cash__transaction` stay shared; they reference per-year rows by id, which still resolves because per-year ids are unique across year schemas.

## Invariants the design relies on
1. **FK direction**: per-year -> shared only (cross-schema FKs are legal in Postgres). Never shared -> per-year.
2. **Globally unique per-year ids**: per-year tables draw `BIGSERIAL` values from sequences owned by the base schema, so a `student_id` stored as TEXT in another plugin never collides between years.
3. **Counters are tenant-wide**: receipt / invoice numbers (`PREFIX-<calendar year>-NNNNNN`) must not restart per year schema.
4. **Cross-year features are explicit**: a plugin that really needs several years uses `ctx.db.forYear(id)` or a per-year bus fan-out; an unscoped `list {}` now means "this year".

## Request flow (target)
SPA `X-Academic-Year` -> gateway `ContextMiddleware` (validated against the tenant's years, active year if absent) -> `RequestContext.academicYearId` -> `EventBus` envelope field -> `PluginRuntime.buildContext` (`ctx.academicYearId`) -> `Database.tenantQuery(tenantId, yearId)`. Public routes, cron and BullMQ workers use the active year.

## How a year schema is made (phase 2 - differs from the first plan)
The base schema stays the **template**: every plugin migration keeps running against it exactly as today, so it holds every table (including the per-year ones, which become the empty template/legacy copy of a split tenant). `YearSchemaService` (`apps/core/src/tenancy/year-schema.service.ts`) derives a year schema from it - per-year tables only, with columns, defaults, indexes, PK/unique/check/foreign keys - and keeps it in sync on every boot (after the plugin migrations in `dev.ts`/`main.ts`) with an idempotent, additive diff (it never drops). Consequences:
- no placement-aware migration runner, no Prisma template split, no per-schema migration ledger: the existing 35 plugin manifests and the Prisma tenant template are untouched;
- ids: the copied defaults still call the **base** sequences, so per-year ids are unique across the tenant's years;
- FKs: per-year -> shared point at the base table, per-year -> per-year stay inside the year schema;
- a year that exists in `scheduling__academic_year` but has no schema gets one on first use (advisory-locked); a year that does not exist is refused;
- erasing a tenant drops its year schemas too (`ProvisioningService.deprovisionTenant`).
Known limit: DDL that is not additive (a DROP COLUMN, a type change) is NOT replayed into year schemas - the same "no DROP in align diffs" rule the Prisma step already follows; `sync` is the place to add it deliberately if ever needed.

## What was built
| Phase | Where |
|---|---|
| 0 placement map | `packages/contracts/src/table-placement.ts` |
| 1 routing | `RequestContext.academicYearId`, envelopes, `EventBus` (ambient year for the same tenant; a payload's `academicYearId` wins), gateway `ContextMiddleware` (`X-Academic-Year`, malformed = 400), `Database` + `YearSchemaRegistry`, `ctx.db.forYear()` / `allYears()`, `ctx.tx(fn, {allYears})`, `t.inYear()` |
| 2 provisioning | `YearSchemaService` (children via `INHERITS`, sync on boot, lazy creation of a new year, erased with the tenant) |
| 3 plugins | students re-enrolment / history / stats / exports, payments receipt+invoice numbering (tenant-wide, advisory lock), `teachers__teacher_year` kept shared |
| 4 data split | `apps/server/src/split-tenant-years.ts` - `npm run years:split` |
| 5 web | `apps/web/src/api.ts` `authHeader()` sends `X-Academic-Year` from `AcademicYearProvider` |

Semantics worth knowing:
- **A request names its year**: the SPA header (`X-Academic-Year`), else the payload's `academicYearId`, else the tenant's active year. A payload year beats the header; an explicit `null` (permanent modules/courses) does not.
- **Callers that say nothing at all** (import scripts) get every year from the students list/export (`readDb`); every other plugin gives them the active year.
- **Cross-year code** uses `ctx.db.allYears()` (reads the base, whose per-year tables are the parents of every year's table) or `ctx.tx(fn, { allYears: true })`. Writes through `allYears` would land in the parent table, outside every year: don't.
- A table's foreign key to itself (`students__enrollment.previous_enrollment_id`) is not copied into year schemas; it stays a plain id.

## Going live on a tenant (nothing here has been done)
1. Deploy the code with `YEAR_SCHEMAS` unset: boot applies control migration `0050_tenant_year_schemas`, nothing else changes.
2. Rehearse on a restored copy of the production database: `DATABASE_URL=<copy> npm run years:split -- --tenant iteam_university --fallback-year <active year id>` (dry run; read the fallback report and the verification).
3. In a quiet window: `DATABASE_URL=<prod> npm run years:split -- --tenant iteam_university --fallback-year <id> --apply` (takes a `pg_dump` into `backups/` first, one transaction, ~20 s on the dev clone).
4. Immediately set `YEAR_SCHEMAS=true` in `/root/eduscola2-prod.config.cjs` and restart: the split and the flag go together. After a split with the flag off, reads still work (the base table spans every year) but new rows would be written to the parent table, outside every year.
5. Roll back: unset the flag, `npm run years:split -- --tenant iteam_university --rollback --apply`.

Known limits: a student/parent portal user resolves their identity in the browsed year only; opening a row of another year needs the request to carry that year (`?academicYearId=` / the row's `academic_year_id`); the subscription caps now count the active year's students; the Administration "database status" page reports the base schema only; DDL that is not additive is not replayed into year schemas.
