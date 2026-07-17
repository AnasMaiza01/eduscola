#!/usr/bin/env bash
#
# stop.sh — stop the eduscola2 dev stack (the mirror image of start.sh).
#
# On this box the stack is managed by PM2 (apps "eduscola2-backend" +
# "eduscola2-web"), and PM2 auto-restarts anything that dies. So killing the
# port listeners ALONE does NOT stop it — PM2 resurrects them within seconds
# (the climbing restart counters in `pm2 list` are the scar tissue of every
# previous run of this script). We therefore `pm2 stop` those apps FIRST, then
# free the ports as a fallback for any copy started detached / outside PM2
# (e.g. by start.sh's foreground mode on a fresh checkout).
#
# Usage:
#   ./stop.sh            # stop the gateway (4010) + frontend (5180)
#   GATEWAY_PORT=4010 FRONTEND_PORT=5180 ./stop.sh   # override the ports

set -uo pipefail

# Always run from the project root (where this script lives).
cd "$(dirname "$0")"

# Ports this app uses (defaults match the project; override via env if needed).
GATEWAY_PORT="${GATEWAY_PORT:-4010}"
FRONTEND_PORT="${FRONTEND_PORT:-5180}"

# The PM2 process names the stack actually runs under on this host.
PM2_APPS=(eduscola2-backend eduscola2-web)

# Stop the PM2-managed apps so PM2 stops resurrecting them. `pm2 stop` leaves
# them registered (status: stopped), so ./start.sh can bring them back later.
stop_pm2_apps() {
  command -v pm2 >/dev/null 2>&1 || return 0
  local app stopped=0
  for app in "${PM2_APPS[@]}"; do
    if pm2 describe "$app" >/dev/null 2>&1; then
      echo "  PM2: stopping $app"
      pm2 stop "$app" >/dev/null 2>&1 || true
      stopped=1
    fi
  done
  # Give PM2 a beat to deliver its signal and release the ports before the
  # port-based fallback runs (otherwise it may still see the dying listener).
  [ "$stopped" -eq 1 ] && sleep 1
  return 0
}

# Print the PIDs listening on a TCP port, one per line. Tries ss, then lsof,
# then fuser — whichever the box has.
pids_on_port() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltnpH "sport = :$port" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u
  elif command -v lsof >/dev/null 2>&1; then
    lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null | sort -u
  elif command -v fuser >/dev/null 2>&1; then
    fuser "$port/tcp" 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -u
  fi
}

# Recursively kill a process AND all its descendants (npm -> sh -> node chain).
kill_tree() {
  local pid="$1"
  local child
  for child in $(pgrep -P "$pid" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null
}

# Free one port: TERM the listener tree, then KILL anything that survives.
stop_port() {
  local label="$1"
  local port="$2"
  local pids
  pids="$(pids_on_port "$port")"

  if [ -z "$pids" ]; then
    echo "  $label (port $port): nothing listening."
    return
  fi

  echo "  $label (port $port): stopping PID(s) $(echo "$pids" | tr '\n' ' ')"
  for pid in $pids; do
    kill_tree "$pid"
  done

  # Give them a moment to exit cleanly, then force-kill any that remain.
  sleep 1
  local remaining
  remaining="$(pids_on_port "$port")"
  if [ -n "$remaining" ]; then
    echo "  $label (port $port): force-killing $(echo "$remaining" | tr '\n' ' ')"
    for pid in $remaining; do
      kill -9 "$pid" 2>/dev/null
    done
  fi
}

echo "Stopping eduscola2 services..."
stop_pm2_apps
stop_port "Gateway " "$GATEWAY_PORT"
stop_port "Frontend" "$FRONTEND_PORT"
echo "Done."
