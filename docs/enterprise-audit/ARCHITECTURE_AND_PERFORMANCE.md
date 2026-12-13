# Architecture, Scalability & Performance Audit — EduScola

Cross-references `FINDINGS.md`.

## 1. Architecture assessment

### Strengths
- **Clean separation:** gateway (HTTP, DB-free) ↔ bus ↔ core (DB/tenancy/plugins) ↔ plugins (own tables, bus-only). Enforced by `npm run boundaries`. Prevents the classic monolith tangle.
- **Contracts as the leaf:** Zod schemas shared; RPC payloads re-marshalled field-by-field (prevents accidental leakage, but see risk below).
- **Tenant isolation by construction:** schema routing pinned/verified (see `DATA_AND_TENANCY.md`).
- **Optional per-year schemas** with `INHERITS` children and a declared placement table — a thoughtful design for academic-year partitioning.
- **Plugin runtime migrations** keep plugins self-describing; `PLUGIN_OWNED` list controls prod migration.
- **Lazy frontend bundles** per surface; Recharts/html2canvas confined to lazy modules; no React Query/shadcn (small, controlled dependency surface).

### Architectural risks
- **Bus re-marshalling drops unknown fields silently** (`control-plane.rpc.ts`). Adding a field to a payload without updating the re-marshaller loses data with no error. Operationally hazardous; needs contract tests.
- **Two migration mechanisms** (runtime + Prisma) is the biggest architectural debt (DATA-01). It creates an environment-dependent source of truth for role permissions.
- **`EVENT_TRANSPORT=memory` in production** means gateway+core must co-reside in one process. This is fine for a single host but **blocks horizontal scale-out** without switching to NATS/Redis and re-validating the bus.
- **Process-local state** (tenant cache TEN-01, token blacklist + rate limiter SEC-03) also assumes a single process.
- **No service boundaries for heavy work:** queues exist but are unused, so CPU/IO-heavy work competes with request handling in the same process (REL-01).

## 2. Scalability

| Dimension | Assessment |
|---|---|
| Horizontal gateway/core | ❌ Requires Redis (revocation, rate limit, cache) + non-memory transport + shared sessions. |
| DB | Single Postgres; schema-per-tenant scales to thousands of tenants but per-tenant heavy queries need indexing. |
| Read replicas | Not configured/observed. |
| Worker offload | ❌ Not wired. |
| Static assets | SPA served by nginx; per-surface lazy chunks; html2canvas/Recharts lazy. ✅ |
| Uploads | Base64-in-JSON inflates payloads (~33%); bounded JSON limits. MinIO for objects. Acceptable at SMB scale, inefficient at large volumes. |

**Scalability verdict:** adequate for a **single-host, many-tenant (hundreds/thousands of small schools)** deployment; **not ready for multi-instance HA** without the shared-state work above.

## 3. Database performance

- **Indexes:** tenant template and plugin migrations declare indexes for common lookups (tenant+email, class/student join keys). No evidence of missing PK/FK indexes on hot paths; exhaustive plan review `NOT VERIFIED`.
- **Query patterns:** row-level scope resolution issues multiple bus calls per request (PERF-01). Bus calls translate to separate DB round-trips/queries. With a teacher in many classes this is the main latency multiplier.
- **N+1 risk:** `ScopeService` fans out `classes.getStudents` per class and `listCourseTeachers` per class (concurrency capped at 4). Pages that also make 15–30 API calls compound this.
- **Caching:** tenant metadata cached (15–300 s). No query/result or scope caching. No Redis.
- **Transactions:** short and targeted (good). No long-running transactions observed.

## 4. Frontend performance

- **Code splitting:** `App.tsx` routes lazy-loaded; catalogues per surface (`requireBundles`); Recharts only in lazy Admin dashboard (`DashboardCharts.tsx`); html2canvas via a single util. ✅
- **Bundle hygiene:** the audit does not execute a build, so chunk sizes are `NOT VERIFIED`; the project explicitly forbids raising `chunkSizeWarningLimit` to hide warnings, which is a good discipline.
- **No React Query / virtualization** — large lists rely on `StudentPicker`/`EntityPicker`; server endpoints are narrow. Acceptable, but heavy tables could jank.
- **i18n:** lazily loaded bundles; one runtime; typed keys. ✅

## 5. Key performance findings

| ID | Severity | Summary |
|---|---|---|
| PERF-01 | Medium | Per-request scope resolution = multiple bus/DB round-trips, per-class N+1 (concurrency 4), no request cache. |
| REL-01 | Medium | Heavy PDF/import/email/report work is synchronous; queues unused. |
| TEN-01 | Low–Med | Process-local tenant cache limits multi-instance correctness. |
| SEC-03 | High | In-memory rate limiting is also a performance/limit-consistency issue at scale. |

### PERF-01 remediation
Memoise resolved scope per (tenant,user,request) — a single promise cached on `req` — and batch roster lookups (one endpoint "my classes + students") instead of per-class calls. Target: constant bus calls per request regardless of class count.

### REL-01 remediation
Wire the existing producers (imports, PDFs, email, reports) to BullMQ with idempotency keys; return `202 + jobId`; add queue depth/latency/failure metrics and alerts. Alternatively delete the unused infrastructure to avoid misleading operators.

## 6. Architecture verdict

Well-layered and isolation-minded, but **single-process by design** and carrying migration debt and dormant async infrastructure. **Performance 5.0/10**, **Maintainability 6.0/10** (clean structure, weak statics/CI and two migration systems).
