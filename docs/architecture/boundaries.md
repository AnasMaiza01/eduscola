# Dependency boundaries

> **Status:** current state, verified 2026-09-24 against `.dependency-cruiser.cjs`
> and the source tree. Part of the [architecture docs](overview.md).

There are two kinds of boundary in this codebase:

1. **Enforced by a tool.** `npm run boundaries` runs dependency-cruiser. A
   violation fails the command. The rules are listed exactly below.
2. **Held by convention only.** Nothing fails if they are broken. These are
   listed separately, because they are easy to mistake for enforced rules.

## 1. What dependency-cruiser enforces

Command: `npm run boundaries` → `depcruise --config .dependency-cruiser.cjs packages apps plugins`

Scope: the `packages/`, `apps/` and `plugins/` trees, **excluding**
`^apps/(web|admin)/` (option `exclude`). `node_modules` is not followed.
TypeScript paths are resolved through the root `tsconfig.json`.

| Rule | From | Forbidden target | Meaning |
|---|---|---|---|
| `no-plugin-to-plugin` | `plugins/<A>/` | `plugins/<B>/` (any other plugin) | Plugins talk to each other only over the bus |
| `no-core-to-plugin` | `apps/core/` | `plugins/` | The platform never depends on a business module |
| `no-plugin-to-core` | `plugins/` | `apps/core/` | Plugins receive DB/bus/logger through the injected `PluginExecutionContext` |
| `contracts-are-leaf` | `packages/contracts/` | `apps/`, `plugins/` | Contracts depend on nothing in the repo |
| `bus-is-shared-leaf` | `packages/bus/` | `apps/`, `plugins/` | The bus depends on contracts only |
| `gateway-decoupled-from-core` | `apps/gateway/` | `apps/core/`, `plugins/` | The gateway talks to core and plugins only through `@eduscola/bus` |
| `no-circular` | anything | a cycle | No circular imports |

Note on the config file's own header comment: it says plugins depend on
"the core SDK boundary (`@eduscola/core`)". The `no-plugin-to-core` rule
forbids exactly that, and no plugin imports it. The rule is the truth; the
comment is out of date.

## 2. What the enforced rules do NOT cover

These gaps are real today. They are listed so nobody assumes a gate protects
them.

### Paths outside the scan

| Area | Why unprotected |
|---|---|
| `apps/web`, `apps/admin` | Excluded by design. Nothing checks, for example, that marketing code doesn't import dashboard code, or that `src/dev/` (Dev Editor) stays dev-only. The dev-only guarantee comes from `import.meta.env.DEV` checks in `App.tsx`, not from a boundary rule |
| `scripts/`, `automation/`, `config/`, `prisma/` | Not in the `depcruise` arguments |

### Directions no rule forbids

| Direction | Current state |
|---|---|
| `apps/server` → anything | Allowed. `dev.ts` imports gateway **source** by relative path (`../../gateway/src/gateway.module`, the Sentry filter, `AuthService`), and 73 of the 79 e2e suites under `apps/server/src/` import gateway source the same way (87 import lines). These are the only relative cross-app imports in the repo |
| `apps/core` → `apps/gateway` | Not forbidden. Doesn't happen today |
| `apps/gateway` → `apps/server` | Not forbidden. Doesn't happen today |
| `plugins/*` → `packages/bus` | Not forbidden. Doesn't happen today |
| `plugins/*` → npm packages | Not forbidden. Today every plugin imports only `@eduscola/contracts`, except `ai-assistant`, which also imports `@mistralai/mistralai` |
| `plugins/*` → `prisma/generated/*` | Not forbidden by any rule (the old `prisma/README.md` claimed "the boundaries gate still restricts plugins to `@eduscola/contracts`"; the gate has no such rule). No plugin imports it today |
| `apps/web`, `apps/admin` → `@eduscola/contracts` | Not checked. Both SPAs deliberately hand-mirror the contract constants they need instead (e.g. `registration-options.ts`, `utils/moduleLabels.ts`, `marketing/offers.ts`), so no build step ties them to the backend |

### Boundaries that only exist at runtime

| Boundary | How it is (partly) held | What is not guaranteed |
|---|---|---|
| Plugin → plugin calls | `ctx.request(target, op, version, payload)` goes through the bus; the target's handler runs only if the target is enabled for the tenant | `ctx.request` does **not** check that the target is listed in the caller's manifest `dependencies`. Any plugin can call any registered plugin's RPC |
| Plugin → database | `ctx.db` runs with `search_path` pinned to `t_<tenant>` | It's the same Postgres role for every tenant. A schema-qualified name (`t_other.table`) or a `control_plane.*` reference is not blocked by the database. Inside `ctx.tx()` the search path is `"t_<tenant>", "control_plane"`. See [tenancy.md](tenancy.md) |
| Event publishing | `validateManifest` rejects a manifest that declares an event outside the plugin's own id prefix | `ctx.publish` itself doesn't check the type against the manifest's `publishes` list at runtime |
| Table ownership | `validateManifest` requires every migration's `up` SQL to *contain* `<namespace>__` | That's a substring check, not a parse. A migration could touch another namespace's table as long as its own prefix appears somewhere |
| Gateway has no DB | No import of `pg`/`Database` in `apps/gateway` today | Nothing forbids it |

## 3. Frontend boundaries (convention only)

- Both SPAs talk to the backend **only over HTTP** through their own
  hand-written API modules (`apps/web/src/api.ts`, `apps/admin/src/api.ts`).
- `apps/web` contains three concerns in one source tree and one bundle: the
  tenant dashboard, the public marketing site (`pages/public/`,
  `pages/LandingPage.tsx`, `marketing/`, `components/marketing/`,
  `i18n/marketing-*`, …) and dev-only tooling (`src/dev/`). There is no
  lint or build rule separating them.
- The two SPAs share no code. `NeivosLogo.tsx` exists as two copies.

## 4. How to check

```sh
npm run boundaries   # dependency-cruiser, the enforced rules above
npm run build        # tsc --noEmit over packages/, apps/ (minus web/admin), plugins/, config/
```

The SPAs have their own type gates: `cd apps/web && npx tsc --noEmit -p .`,
`npm run admin:typecheck`, `npm run test:ui:typecheck`.
