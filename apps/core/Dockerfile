# syntax=docker/dockerfile:1
#
# Core service — owns the database, migrations, plugin runtime and the
# control-plane RPC. Serves NO HTTP; talks to the gateway purely over NATS.
# Build context = repo root:
#   docker build -f apps/core/Dockerfile -t eduscola-core .
#
# Runs `apps/server/src/main.ts` (the composition root that wires the concrete
# plugin list). Migrations run automatically on boot (MigrationRunner).

# --- deps ------------------------------------------------------------------
FROM node:20-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# --- runner ----------------------------------------------------------------
FROM node:20-slim AS runner
ENV NODE_ENV=production \
    EVENT_TRANSPORT=nats \
    TS_NODE_TRANSPILE_ONLY=true
WORKDIR /app
RUN addgroup --system app && adduser --system --ingroup app app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY plugins ./plugins
USER app
# No exposed port — RPC only, over NATS.
CMD ["npm", "run", "start:core"]
