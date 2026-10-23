# Architecture overview

> **Status:** a description of the repository **as it is**, verified against the
> code and the running processes on 2026-09-24. Where older documentation or
> code comments describe something different, this file says so explicitly
> under *Documented / future intent*. It does not propose changes.
>
> Companion documents: [boundaries](boundaries.md) · [tenancy](tenancy.md) ·
> [auth](auth.md) · [plugins](plugins.md) · [database](database.md) ·
> [`prisma/README.md`](../../prisma/README.md)

## What the system is

EduScola is a multi-tenant education ERP. One deployment serves many
institutions ("tenants" / schools). Each tenant's business data lives in its
own PostgreSQL schema; platform data (tenants, users, roles, plugins,
migrations…) lives in a shared `control_plane` schema.

The backend is a set of NestJS modules plus 35 plugin packages, written in
TypeScript and run **directly with `ts-node`** (there is no compiled build of
the backend; `npm run build` is `tsc --noEmit`, a typecheck). The frontends are
two React + Vite single-page apps.

## Workspaces

npm workspaces: `packages/*`, `apps/*`, `plugins/*` (root `package.json`).

| Workspace | Package | Role |
|---|---|---|
| `packages/contracts` | `@eduscola/contracts` | zod schemas + TS types shared by gateway, core and plugins; the plugin manifest schema; also password policy and field encryption (`src/security/`) |
| `packages/bus` | `@eduscola/bus` | the event bus (`EventBus`, in-memory and NATS transports) plus the shared runtime services every backend process uses: config, logger, request context, metrics, Sentry |
| `apps/core` | `@eduscola/core` | the platform: control-plane repository + RPC surface, plugin runtime, migrations, tenancy/provisioning, cache, mail, Teams, BullMQ queues and workers |
| `apps/gateway` | `@eduscola/gateway` | the HTTP API (NestJS controllers, guards, middleware). Holds no database connection |
| `apps/server` | `@eduscola/server` | the process entrypoints (`dev.ts`, `main.ts`), two CLI tools, and the 79 backend e2e suites |
| `apps/web` | `@eduscola/web` | tenant dashboard **and** public marketing site (one Vite app) |
| `apps/admin` | `@eduscola/admin` | platform-owner ("Super Admin") backoffice (separate Vite app) |
| `plugins/*` (35) | `@eduscola/plugin-<name>` | one package per business module; each is `package.json` + `tsconfig.json` + a single `src/index.ts` |

Outside the workspaces: `prisma/` (schemas + Prisma migrations), `scripts/`
(operator tools), `automation/` (AI Fixer watcher, Dev Editor), `config/`
(tenant settings YAML), `deploy/` (infrastructure files), `docs/`.

## Current runtime topology

This is what actually runs today (pm2 process list, 2026-09-24):

```mermaid
flowchart LR
  subgraph Browser
    WEB["apps/web SPA<br/>(dashboard + marketing)"]
    ADM["apps/admin SPA<br/>(backoffice)"]
  end

  NGINX["system nginx<br/>(config in /etc/nginx, not in the repo)"]

  subgraph PROC["ONE Node process per environment<br/>pm2 'eduscola2-prod' / 'eduscola2-backend'<br/>npm run dev:server → apps/server/src/dev.ts"]
    GW["GatewayModule<br/>(HTTP controllers, guards)"]
    BUS[("@eduscola/bus<br/>InMemoryTransport<br/>EVENT_TRANSPORT=memory")]
    CORE["PlatformModule (apps/core)<br/>control-plane RPC 'core'<br/>PluginRuntime"]
    PLUG["33 registered plugins"]
  end

  PG[("PostgreSQL<br/>control_plane + t_&lt;tenant&gt; schemas")]
  REDIS[("Redis :6380<br/>BullMQ")]
  WORK["4 pm2 workers<br/>email · pdf · import · report"]

  WEB -->|HTTPS /api| NGINX
  ADM -->|HTTPS| NGINX
  NGINX --> GW
  GW -- "bus.request({targetPlugin, operation, version})" --> BUS
  BUS --> CORE
  BUS --> PLUG
  PLUG -- "ctx.request / ctx.publish" --> BUS
  CORE --> PG
  PLUG -- "ctx.db (search_path = t_&lt;tenant&gt;)" --> PG
  WORK --> REDIS
  WORK -- "HTTP with a short-lived internal Admin JWT" --> GW
```

Key facts behind the diagram:

- **Single process.** `apps/server/src/dev.ts` builds one Nest application from
  `@Module({ imports: [PlatformModule, GatewayModule] })`. Gateway, core and all
  plugins share one in-memory bus. The production pm2 app `eduscola2-prod`
  runs this same file (`npm run dev:server`), and `EVENT_TRANSPORT=memory` in
  both the dev `.env` and the prod process environment.
- **Boot sequence of `dev.ts`:** run control-plane migrations
  (`MigrationRunner.runControlPlane()`) → provision tenant `acme` if absent →
  register every plugin in its import list → for **every** tenant, seed
  default roles, grant each plugin's entitlement and `enableForTenant()` it
  (which applies that plugin's pending migrations) → seed a demo `admin`
  account unless `NODE_ENV=production` → start the outbox relay (every 5 s)
  and the soft-deleted-tenant purge (every 24 h) → listen.
- **Workers** (`apps/core/src/workers/*.worker.ts`) are separate pm2 processes
  consuming BullMQ queues on a dedicated Redis. Except the email worker, they
  call back into the gateway over HTTP rather than re-implementing logic.
- **nginx** serves the built SPA from `/var/www/eduscola.net` and proxies the
  API to the prod process. Its vhost files live in `/etc/nginx`, not in git.
- **Deploy** is `./deploy.sh` (migrate → typecheck → build → publish → pm2
  restart → health check). See [database.md](database.md) for which database
  its migration step targets.

## Request path (authenticated API call)

1. Browser → nginx → gateway middleware chain (metrics, security headers, rate
   limit, origin guard, `SubdomainTenantResolver`, `ContextMiddleware`, MFA
   enforcement) → global `DeletedTenantGuard` → controller guards
   (`AuthGuard`, `FeatureGuard`, `RolesGuard`, …). Details: [auth.md](auth.md).
2. The controller calls `bus.request({ targetPlugin, operation, version,
   tenantId, payload })`. The tenant id comes from the verified JWT.
3. The plugin runtime re-checks that the plugin is enabled for that tenant,
   builds a `PluginExecutionContext` (tenant-scoped DB handle, logger,
   `request`/`publish`/`tx`) and runs the handler.
4. The handler's SQL runs with `search_path` pinned to `t_<tenant>`.
   Details: [tenancy.md](tenancy.md).

## Documented / future intent (not current reality)

- **Two-process microservices over NATS.** `apps/server/src/main.ts` (core
  alone) and `apps/gateway/src/main.ts` (gateway alone) exist, and the bus
  ships a `NatsTransport`. `dev.ts`'s own header calls itself "purely a
  local-dev convenience" and says production runs two services over NATS.
  That is not what runs: production is the single `dev.ts` process on the
  in-memory bus. The split entrypoints are maintained but not exercised in
  any running environment.
- **Container deployment.** `apps/{core,gateway,web}/Dockerfile`, four
  `docker-compose*.yml` files, `deploy/Caddyfile` and
  `.github/workflows/deploy.yml` (which deploys with `docker compose` over
  SSH) describe a containerised deployment. None of it is used on the
  production host, and the repository has no git remote configured, so the
  GitHub workflows do not run anywhere.
- **Prisma as the schema source of truth.** Stated by CLAUDE.md and the old
  `prisma/README.md`. In practice the production database is created and
  upgraded by the runtime migration mechanisms. See [database.md](database.md).
