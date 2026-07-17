#!/usr/bin/env bash
#
# start.sh — start the whole eduscola2 dev environment with ONE command.
#
# Two modes, picked automatically:
#
#   PM2 mode (this box) — the stack is registered with PM2 as "eduscola2-backend"
#     + "eduscola2-web". We start those apps and then WAIT until they actually
#     answer before reporting success, so the script can never print a green
#     "running" over a stack that crashed on boot. Stop it with ./stop.sh.
#
#   foreground mode (fresh checkout, no PM2 apps) — run the two dev processes in
#     the foreground over an in-memory bus (no NATS broker needed):
#       1. backend  → npm run dev:server   (gateway HTTP + core DB/plugins/RPC)
#       2. frontend → npm run dev  (@eduscola/web, vite)
#     Press Ctrl+C to stop BOTH cleanly.
#
# For a REAL two-process split over NATS instead, run in two terminals:
#   EVENT_TRANSPORT=nats npm run core
#   EVENT_TRANSPORT=nats npm run gateway
# (and start the frontend separately). Requires a NATS server on NATS_URL.

set -uo pipefail

# Always run from the project root (where this script lives).
cd "$(dirname "$0")"

# Ports (defaults match the project; override via env if needed).
GATEWAY_PORT="${GATEWAY_PORT:-4010}"
FRONTEND_PORT="${FRONTEND_PORT:-5180}"

# The PM2 process names the stack runs under on this host.
PM2_APPS=(eduscola2-backend eduscola2-web)

# Poll an HTTP endpoint until it answers (2xx/3xx/4xx — anything but a refused
# connection) or we give up. Returns 0 the moment the port is serving.
wait_http() {
  local url="$1" tries="${2:-60}" i=0
  while [ "$i" -lt "$tries" ]; do
    if curl -s -o /dev/null --max-time 2 "$url" 2>/dev/null; then
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  return 1
}

# True if a TCP port already has a listener.
port_busy() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH "sport = :$port" 2>/dev/null | grep -q .
  else
    curl -s -o /dev/null --max-time 1 "http://localhost:$port" 2>/dev/null
  fi
}

# True only if pm2 exists AND every stack app is registered with it.
pm2_registered() {
  command -v pm2 >/dev/null 2>&1 || return 1
  local app
  for app in "${PM2_APPS[@]}"; do
    pm2 describe "$app" >/dev/null 2>&1 || return 1
  done
  return 0
}

report_running() {
  echo ""
  echo "Services running at:"
  echo "  Frontend: http://localhost:${FRONTEND_PORT}"
  echo "  Gateway:  http://localhost:${GATEWAY_PORT}"
}

# ---------------------------------------------------------------------------
# PM2 mode — preferred: it matches how the box actually runs the stack, and it
# is what ./stop.sh (pm2 stop) is the mirror of.
# ---------------------------------------------------------------------------
if pm2_registered; then
  echo "Starting eduscola2 via PM2 (${PM2_APPS[*]})..."
  # `pm2 start <name>` brings a stopped app online and is a no-op if it is
  # already online — so running this twice is harmless.
  pm2 start "${PM2_APPS[@]}" >/dev/null 2>&1 || true

  echo "Waiting for services to answer..."
  ok=1
  if wait_http "http://localhost:${GATEWAY_PORT}/health"; then
    echo "  Gateway  (port ${GATEWAY_PORT}): up"
  else
    echo "  Gateway  (port ${GATEWAY_PORT}): NOT responding — see 'pm2 logs eduscola2-backend'"
    ok=0
  fi
  if wait_http "http://localhost:${FRONTEND_PORT}"; then
    echo "  Frontend (port ${FRONTEND_PORT}): up"
  else
    echo "  Frontend (port ${FRONTEND_PORT}): NOT responding — see 'pm2 logs eduscola2-web'"
    ok=0
  fi

  if [ "$ok" -eq 1 ]; then
    report_running
    echo ""
    echo "Stop both with ./stop.sh"
    exit 0
  fi
  echo ""
  echo "One or more services did not come up. Check the pm2 logs above, then"
  echo "run ./stop.sh and retry."
  exit 1
fi

# ---------------------------------------------------------------------------
# Foreground mode — fresh checkout with no PM2 apps registered.
# ---------------------------------------------------------------------------
GATEWAY_PID=""
FRONTEND_PID=""

# Recursively kill a process AND all its descendants.
# (npm run … spawns a chain: npm -> sh -> node, so we can't just kill the top.)
kill_tree() {
  local pid="$1"
  local child
  for child in $(pgrep -P "$pid" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null
}

# Stop both services (and everything they spawned) on Ctrl+C / exit.
cleanup() {
  echo ""
  echo "Stopping services..."
  [ -n "$GATEWAY_PID" ]  && kill_tree "$GATEWAY_PID"
  [ -n "$FRONTEND_PID" ] && kill_tree "$FRONTEND_PID"
  wait 2>/dev/null
  echo "Stopped."
  exit 0
}
trap cleanup INT TERM

# Refuse to spawn onto a busy port instead of printing a false success and then
# dying with EADDRINUSE (that was the old bug when the PM2 stack was up).
for p in "$GATEWAY_PORT" "$FRONTEND_PORT"; do
  if port_busy "$p"; then
    echo "Port $p is already in use — the stack may already be running."
    echo "Run ./stop.sh first, then retry."
    exit 1
  fi
done

# Kill both children then exit non-zero (used when startup never completes).
fail() {
  echo "$1"
  [ -n "$GATEWAY_PID" ]  && kill_tree "$GATEWAY_PID"
  [ -n "$FRONTEND_PID" ] && kill_tree "$FRONTEND_PID"
  exit 1
}

echo "Starting backend (gateway + core, in-process)..."
npm run dev:server &
GATEWAY_PID=$!

echo "Starting frontend..."
npm run dev --workspace @eduscola/web &
FRONTEND_PID=$!

# Do not claim success until they actually answer — and bail if a child dies
# during startup rather than waiting forever on a half-up stack.
echo "Waiting for services to answer..."
if ! wait_http "http://localhost:${GATEWAY_PORT}/health"; then
  fail "Backend did not come up on port ${GATEWAY_PORT} (see output above)."
fi
if ! wait_http "http://localhost:${FRONTEND_PORT}"; then
  fail "Frontend did not come up on port ${FRONTEND_PORT} (see output above)."
fi

report_running
echo ""
echo "Press Ctrl+C to stop both."
echo ""

# Keep the script alive while both processes run.
wait
