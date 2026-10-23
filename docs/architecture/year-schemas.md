# Schema per academic year

Status: **Phase 1 done (routing plumbing: context, bus, gateway header, `Database` + `YearSchemaRegistry`, `tenant_year_schemas`, `e2e:year-routing`)**; phases 2-5 pending. Nothing here is live; every phase ships behind `YEAR_SCHEMAS` (default off) and prod is not touched until a deploy is requested. Motivation: `docs/architecture/academic-year-audit.md` (the year is a column every plugin, route and page filters on its own).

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

## Phases
0 design + placement map · 1 routing plumbing (flag off = identical) · 2 provisioning, ledger scope per schema, placement-aware migrations, Prisma template split · 3 plugin changes and cross-year features · 4 data split script for `iteam_university` (dry-run, `pg_dump`, rehearsal on a prod clone, `--finalize`) · 5 web header + docs.

## Rollback
Flag off restores single-schema behaviour. The split script leaves source rows in the base schema until an explicit `--finalize`.
