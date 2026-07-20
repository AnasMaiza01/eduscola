# syntax=docker/dockerfile:1
#
# Frontend — Vite build served by Nginx. Build context = repo root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg VITE_GATEWAY_URL=https://api.eduscola.com \
#     --build-arg VITE_PUBLIC_DOMAIN=eduscola.com \
#     -t eduscola-web .
#
# Vite inlines VITE_* env at BUILD time, so the API host + public domain are
# baked in via build args. Nginx serves the static SPA with a subdomain-agnostic
# `server_name _` and history-API fallback (see nginx.conf).

# --- build -----------------------------------------------------------------
FROM node:20-slim AS build
WORKDIR /app
ARG VITE_GATEWAY_URL=https://api.eduscola.com
ARG VITE_PUBLIC_DOMAIN=eduscola.com
ENV VITE_GATEWAY_URL=$VITE_GATEWAY_URL \
    VITE_PUBLIC_DOMAIN=$VITE_PUBLIC_DOMAIN
COPY package.json package-lock.json ./
# The web workspace's manifest MUST be present before `npm ci`: apps/web is the
# only workspace that keeps its own deps (react, vite, …) instead of hoisting
# them to the root package.json. Without this line npm installs root deps only,
# and the build dies on `error TS2688: Cannot find type definition file for
# 'vite/client'`. Copied separately from the sources below so the (slow)
# install layer stays cached across source-only changes.
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build --workspace @eduscola/web

# --- runner (Nginx) --------------------------------------------------------
FROM nginx:1.27-alpine AS runner
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=4s --retries=3 CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
