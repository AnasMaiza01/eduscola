#!/usr/bin/env bash
#
# start.sh — start the whole eduscola2 dev environment with ONE command.
#
# It starts two things and runs them together:
#   1. the backend (combined dev server) → npm run dev:server
#        Co-hosts the gateway (HTTP) + core (DB/plugins/RPC) in ONE process over
#        an in-memory bus, so no NATS broker is needed for local dev.
#   2. the React frontend               → npm run dev --workspace @eduscola/web
#
# For a REAL two-process split over NATS instead, run in two terminals:
#   EVENT_TRANSPORT=nats npm run core
#   EVENT_TRANSPORT=nats npm run gateway
# (and start the frontend separately). Requires a NATS server on NATS_URL.
#
# Press Ctrl+C to stop BOTH cleanly.

# Always run from the project root (where this script lives).
cd "$(dirname "$0")"

# Ports (used only for the friendly message below; defaults match the project).
GATEWAY_PORT=4010
FRONTEND_PORT=5180

GATEWAY_PID=""
FRONTEND_PID=""

# Recursively kill a process AND all its descendants.
# (npm run … spawns a chain: npm -> sh -> node, so we can't just kill the top one.)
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

echo "Starting backend (gateway + core, in-process)..."
npm run dev:server &
GATEWAY_PID=$!

echo "Starting frontend..."
npm run dev --workspace @eduscola/web &
FRONTEND_PID=$!

echo ""
echo "Services running at:"
echo "  Frontend: http://localhost:${FRONTEND_PORT}"
echo "  Gateway:  http://localhost:${GATEWAY_PORT}"
echo ""
echo "Press Ctrl+C to stop both."
echo ""

# Keep the script alive while both processes run.
wait
