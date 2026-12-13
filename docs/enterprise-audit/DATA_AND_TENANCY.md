# Data Integrity & Multi-Tenancy Audit — EduScola

Cross-references `FINDINGS.md`. Focus: transactional correctness, constraints, migration integrity, tenant isolation.

## 1. Tenant isolation model (verified)

- **Physical isolation:** each tenant is a Postgres schema `t_<tenant>`. Control-plane data (`t_control_plane`: users, memberships, leads, CMS, plan requests, audit) is separate from tenant data.
- **Routing is pinned, not trusted.** `DatabaseService` sets `search_path` per connection and **verifies** it before returning the client; it refuses SQL containing `search_path` or a `t_` schema qualifier and asserts a tenant context exists (`apps/core/src/database/database.service.ts`). `quoteSqlIdentifier` is used for dynamic identifiers.
- **Tenant-db service is fail-closed** (`tenant-db.service.ts`): no context ⇒ no connection.
- **Subdomain binding:** `ContextMiddleware` refuses a token whose `tenantId` differs from the resolved subdomain tenant (`context.middleware.ts:94-103`).
- **Per-year schemas (optional):** off unless `YEAR_SCHEMAS=true`; per-year tables are `INHERITS` children; `allYears()` is the sanctioned cross-year read. Placement is declared in `packages/contracts/src/table-placement.ts` and gated by `e2e:table-placement`.

**TEN-01 (Low–Medium, Potential):** core tenant-metadata cache is process-local (`cache.service.ts:30-37`), so horizontal scaling of core would make subscription/role/plugin toggles eventual (TTL 15–300 s) on other instances.

**Verdict:** isolation primitives are among the strongest parts of the system. Sampled queries across students, grades, internships, payments, documents showed correct tenant parameters and no client-controlled schema/table names.

## 2. Transactional correctness

| Flow | State | Evidence |
|---|---|---|
| Grade bulk write | ✅ atomic inside `ctx.tx` | `plugins/grades/src/index.ts` (`bulkCreate`, transaction) |
| Payment create (cash/cheque/transfer) | ✅ atomic; double-debit + expense coupling guarded | `plugins/payments/src/index.ts` |
| Internship status transitions | ✅ guarded by `STAGE_TRANSITIONS` + scope check | `plugins/internships/src/services/*` |
| Health-internship placement (take a place) | ✅ create `accepted` + quota decrement in one transaction | `plugins/health-internships` |
| Enrolment / class membership | ✅ single write path (`classes.setStudentClass`/`applyMembership`) | classes plugin |
| Tenant provisioning | ✅ idempotent schema creation + role seeding | `provisioning.service.ts` |

**Gaps / risks:**
- **REL-02:** tenant audit is written **outside** the business transaction (fire-and-forget), so an audit row and the change it describes can disagree after a crash. For grades/payments this weakens forensic integrity.
- Cross-module references are plain TEXT ids resolved over the bus (by design); there is no FK across plugin boundaries, so a stale reference is possible after a delete unless the owning plugin handles it. Sampled deletes clean up dependents in code; exhaustive referential-integrity proof is `NOT VERIFIED`.

## 3. Schema constraints & cascades

- Prisma tenant schema (`prisma/tenant/schema.prisma:1180+`) declares **28 `onDelete: Cascade`**, **2 `Restrict`**, **4 `SetNull`**. Cascade is used for parent-owned children (e.g. student → documents/notes); `Restrict` protects financial/academic anchors. This is a reasonable default.
- **DATA risk:** broad cascade on student deletion can silently remove academic history. The tenant purge path is soft-delete + delayed hard delete, which mitigates accidental loss, but a manual `DELETE` of a student cascades many children. Verify that any "delete student" feature is soft-delete only (tenant-level purge is the only hard delete).
- Money columns are integer minor units (`Decimal`/int) in the payments plugin; grades are numeric. No float money arithmetic observed.

## 4. Migrations (DATA-01, High potential)

- **Two migration mechanisms exist:** runtime (`apps/core/src/migrations/control-plane.migrations.ts`, 61 entries) and Prisma (`prisma/control/migrations`, 26 folders + `0_init`). Only two Prisma files carry the "Twin of the runtime control-plane migration" marker (`0053`, `0058`).
- **Production migration path:** `deploy.sh` runs `prisma:migrate` (control + tenant template) then `plugins:migrate` then `years:sync`. The prod entrypoint `apps/server/src/dev.ts` runs schema/plugin migrations but **does not** call `runControlPlane`; the runtime list is therefore the dev-only path for many role-permission backfills (e.g. `portal.teacher.classes` appears only in the runtime list).
- **Consequence (potential):** existing production tenants may not receive role-permission defaults/backfills that dev has, producing environment-dependent authorization. **This cannot be confirmed without reading the prod DB** (out of scope), so it is logged as *potential* — but `CLAUDE.md` itself flags the same trap.
- **Tenant template ⇄ runtime alignment:** the template must not declare partial indexes or DROP statements that runtime avoids; this is documented and enforced by `prisma:drift` in dev, but drift is not run in CI (OPS-03).

**Required outcome:** one canonical migration mechanism; a CI test that every runtime ID has a Prisma twin; and a staging comparison of `roles.permissions` after deploy.

## 5. PII protection (SEC-05, High)

- **Encrypted (verified uses of `encryptField`):** control-plane user `full_name`/`phone`, leads `name`, CMS `contact_person`, `mfa_secret` (single ciphertext blob), integration config fields, and health-internship supervisors (name/phones).
- **Plaintext (verified):** tenant student record — `name, email, phone1, phone2, address, parent_email, parent_phone, cin, passport, date_of_birth` (`prisma/tenant/schema.prisma:1180+`). Parents/staff contact fields and academic records are likewise unencrypted at the column level.
- **Backups** are unencrypted gzip (OPS-04), so even encrypted columns are only safe if the key is separate — but plaintext columns are exposed in any dump.

**Recommendation:** encrypt the highest-sensitivity tenant columns (national id/passport, parent contact, address) with the existing field cipher + blind indexes; keep key material in a KMS/secrets store; encrypt backups.

## 6. Retention & purge (COMP-01)

- **Tenant purge:** soft-delete (`deleted_at`, `purge_after` +15 days) → daily `purgeExpiredTenants` (`main.ts:139-145`) hard-drops the schema. Audited. ✅
- **Analytics retention:** `pruneSiteEvents` (12-month window) exists but has **no scheduler** (`control-plane.repo.ts:2439-2440`; only outbox + tenant purge are on timers). ❌ → events retained indefinitely.

## 7. Backup & restore (OPS-04)

- `scripts/backup.sh` performs `pg_dump` (gzip, rotation, optional S3). Not invoked by `deploy.sh` (OPS-01). Unencrypted at rest. No automated restore drill or verified-restore. **Enterprise gap:** RPO/RTO are undefined and untested.

## 8. Summary

| Area | Rating |
|---|---|
| Isolation primitives | Strong (7/10) |
| Transactional financial/academic writes | Good |
| Constraint design | Good (cascade breadth to watch) |
| Migration integrity | **Weak / divergent (High)** |
| PII at rest | **Weak (High)** |
| Retention | Partial (analytics gap) |
| Backup/restore | Weak |
