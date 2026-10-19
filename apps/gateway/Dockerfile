# syntax=docker/dockerfile:1
#
# Gateway service — the HTTP front door. Build context = repo root:
#   docker build -f apps/gateway/Dockerfile -t eduscola-gateway .
#
# The app runs on ts-node (transpile-only) — the exact model used in dev — so
# ts-node/typescript/tsconfig-paths live in `dependencies` and survive
# `npm ci --omit=dev`. Multi-stage keeps build tooling out of the final image.

# --- deps: production node_modules only ------------------------------------
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# --- runner ----------------------------------------------------------------
FROM node:24-slim AS runner
ENV NODE_ENV=production \
    EVENT_TRANSPORT=nats \
    GATEWAY_PORT=4010 \
    TS_NODE_TRANSPILE_ONLY=true
WORKDIR /app
RUN addgroup --system app && adduser --system --ingroup app app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY plugins ./plugins
USER app
EXPOSE 4010
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.GATEWAY_PORT||4010)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start:gateway"]
