# eduscola2 — Platform Foundation (Phase 1)

> The **operating system for plugins**. This repository is *not* an ERP with
> features — it is the platform that makes business plugins possible. Business
> logic lives exclusively in plugins; `core` contains none.

## What Phase 1 delivers

| Layer | What it does | Where |
|---|---|---|
| **Core platform** | Config, context propagation, observability | `apps/core/src/{config,context,observability}` |
| **Multi-tenancy** | Schema-per-tenant provisioning + control plane | `apps/core/src/{tenancy,control-plane}` |
| **Data layer** | Per-tenant schema routing, migration runner + ledger | `apps/core/src/{database,migrations}` |
| **Event backbone** | Envelope enforcement, pub/sub, request/reply, outbox | `apps/core/src/events` |
| **Plugin runtime** | Registry, lifecycle, contract enforcement, dispatch | `apps/core/src/plugins` |
| **Contracts** | Event envelope, subjects, transport port, manifest schema | `packages/contracts` |
| **Test plugin** | Minimal non-business plugin proving the runtime E2E | `plugins/test-ping` |
| **Composition root** | The one place that knows concrete plugins + bootstraps | `apps/server` |

## Architecture invariants (mechanically enforced)

- `core` **never** imports a plugin. A plugin **never** imports another plugin or
  core internals — only `@eduscola/contracts` + the core SDK surface. Enforced by
  `.dependency-cruiser.cjs` (`npm run boundaries`).
- **Both** communication styles are first-class: events (state propagation) and
  request/reply over the same backbone (synchronous queries).
- The **transport is a port** with two adapters — `InMemoryTransport` (default,
  no broker) and `NatsTransport` (JetStream, production). Plugin code is identical
  under both, which is what makes a plugin a future microservice.
- No query runs without a resolved tenant context.

## Run it

```bash
npm install
cp .env.example .env          # point DATABASE_URL at your Postgres
npm run typecheck             # whole monorepo compiles
npm run boundaries            # module-boundary rules pass
npm run migrate:control       # bring up the control-plane schema
npm run e2e                   # end-to-end proof (in-memory transport)

# Production-transport verification (requires a running broker):
nats-server -js -sd /tmp/nats-js         # NATS with JetStream
npm run e2e:nats              # same E2E, real NATS/JetStream backbone
npm run parity                # in-memory ≡ NATS: identical observable behaviour
```

`EVENT_TRANSPORT=memory` (default) needs no broker. `EVENT_TRANSPORT=nats`
exercises the production transport: events go through a JetStream stream
(`ESC_EVENTS`, subjects `esc.evt.>`, durable + at-least-once); request/reply
uses core NATS (`esc.rpc.>`). Verified identical to in-memory via `npm run parity`.

## Phase-1 success criteria (verified by `npm run e2e`)

1. A tenant can be created and isolated
2. A plugin can be registered and enabled
3. Tenant schema routing works
4. Events can be published and consumed
5. Request/reply works over the backbone
6. The migration system runs per tenant/plugin (idempotent ledger)
7. Contract enforcement prevents invalid plugins
8. A non-business test plugin runs end-to-end

## Explicitly NOT in Phase 1

No business plugins (Students/Finance/…), no feature screens, no domain logic.
Those are later phases and arrive only as plugins.
