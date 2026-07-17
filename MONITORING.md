# EduScola — Observability & Monitoring

Full observability for the platform: Prometheus metrics, Grafana dashboards,
Sentry error tracking, Loki logs, Uptime Kuma, and Alertmanager alerting.
**Everything is opt-in and additive** — with the toggles off, the platform runs
exactly as before.

---

## TL;DR — bring it up

```bash
# 1. Enable metrics in the app (.env / .env.production)
PROMETHEUS_ENABLED=true
PROMETHEUS_NAMESPACE=eduscola
METRICS_TOKEN=<a long random string>        # protects /metrics

# 2. Set Grafana + alert secrets (see .env.example), then start the overlay:
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml \
  --env-file .env.production --profile monitoring up -d
```

The main stack is untouched unless you both include `docker-compose.monitoring.yml`
**and** pass `--profile monitoring`.

---

## What runs where

| Service       | Port  | Exposed?                | Purpose                                |
| ------------- | ----- | ----------------------- | -------------------------------------- |
| Gateway       | 4010  | `/metrics` (internal)   | HTTP + app metrics                     |
| Core          | 4011  | `/metrics` (internal)   | bus + DB metrics (standalone listener) |
| Prometheus    | 9090  | internal only           | scrape + alert rules                   |
| Grafana       | 3000  | host (put behind Caddy) | dashboards                             |
| Loki          | 3100  | internal only           | log storage                            |
| Promtail      | 9080  | internal only           | ships container logs → Loki            |
| Alertmanager  | 9093  | internal only           | routes alerts (email/Slack)            |
| Uptime Kuma   | 3001  | host                    | uptime checks + alerting               |
| node-exporter | 9100  | internal only           | host CPU/mem/disk/net                  |

## 1. Metrics (`/metrics`)

`prom-client` in `@eduscola/bus` (shared by gateway + core). No-op unless
`PROMETHEUS_ENABLED=true`. All series are prefixed with `PROMETHEUS_NAMESPACE`
(default `eduscola`) and carry a `service` label (gateway/core). Key metrics:

- `*_http_request_duration_seconds` (histogram, labels: method/route/status/**tenant**)
- `*_http_requests_total`, `*_http_errors_total` (counters, tenant-labelled)
- `*_http_active_connections` (gauge)
- `*_bus_messages_total` (counter, labels: kind/**tenant**)
- `*_db_query_duration_seconds` (histogram, label: scope=control|tenant)
- Node.js runtime (memory, CPU, GC, event-loop lag) via `collectDefaultMetrics`.

**Protection:** `/metrics` is `@Public` but the gateway is only reachable on the
docker `internal` network in production (Prometheus scrapes it there, never the
public edge). Set `METRICS_TOKEN` to additionally require a bearer/`?token=`.

Scrape it manually:
```bash
curl -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:4010/metrics
```

## 2. Grafana

`http://<host>:3000` — login with `GF_SECURITY_ADMIN_USER` /
`GF_SECURITY_ADMIN_PASSWORD` (from `.env`). The Prometheus + Loki datasources and
two dashboards (**EduScola — API**, **EduScola — Node.js & Runtime**) are
auto-provisioned from `deploy/monitoring/grafana/`. Add more by dropping a JSON
into `deploy/monitoring/grafana/dashboards/` (picked up within 30s), or import a
community dashboard by ID (e.g. `1860` Node Exporter Full, `11159` Node.js).

## 3. Sentry (error tracking + performance)

SaaS — no container. Opt-in via DSNs (no-op when unset):
- Backend: `SENTRY_DSN` (init in gateway + core; 5xx reported via
  `SentryExceptionFilter`, `tracesSampleRate=0.1`).
- Frontend: `VITE_SENTRY_DSN` (`@sentry/react` in `apps/web`, `ErrorBoundary`,
  Web Vitals + browser tracing). Source maps upload during build when
  `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` + `SENTRY_PROJECT` are set.
- `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` (commit SHA) tag events.

View errors at your Sentry project dashboard.

## 4. Logs (Loki + Grafana)

Promtail tails all Docker containers and ships to Loki; app logs are Pino JSON,
so `level`/`component`/`tenantId` become Loki labels. Explore in Grafana →
Explore → Loki, e.g. `{container="eduscola-gateway-1"} | json | level="error"`.

## 5. Uptime Kuma

`http://<host>:3001` — first run sets the admin password. Add monitors for
`http://gateway:4010/health`, `http://core:4011/metrics`, and the public site;
configure email/Telegram/Slack notifications in its UI. Pair with an **external**
checker (UptimeRobot/Better Uptime) for true outside-in coverage.

## 6. Alerting (Alertmanager)

Prometheus evaluates `deploy/monitoring/alert-rules.yml` and forwards to
Alertmanager (`deploy/monitoring/alertmanager.yml`). Rules: `ServiceDown`,
`HighErrorRate` (>5% 5xx/5m), `HighLatency` (p95 >500ms/5m), `HighMemoryUsage`,
`HighCPUUsage`. Set `ALERT_EMAIL_TO` / `ALERT_SLACK_WEBHOOK` (+ SMTP vars) in
`.env`. Test with a fake alert:
```bash
curl -XPOST http://alertmanager:9093/api/v2/alerts -H 'Content-Type: application/json' \
  -d '[{"labels":{"alertname":"Test","severity":"critical"}}]'
```

## 7. Verify (`npm run e2e:monitoring`)

Asserts `/metrics` returns valid Prometheus output with every required family,
tenant labelling, and token protection, plus that all stack config files exist.
Reachability of Grafana/Prometheus/Uptime is probed best-effort (never fails when
the stack is down).

## Security notes

- `/metrics` never leaves the internal network in production; `METRICS_TOKEN`
  adds auth if you must expose it.
- All secrets (Sentry DSN, Slack webhook, SMTP password, Grafana password) live
  in `.env` / `.env.production` and are **never committed**.
- Grafana + Uptime Kuma are the only host-exposed ports — front them with
  Caddy/basic-auth or a firewall allowlist.
