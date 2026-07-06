#!/usr/bin/env bash
#
# stop.sh — free the ports eduscola2 uses by killing whatever is listening on
# them. The mirror image of start.sh: use it when a previous run was detached
# (e.g. started in the background) and Ctrl+C isn't available to stop it.
#
# It kills whatever process is bound to each port — the whole process tree —
# so a `npm run … -> sh -> node` chain is stopped completely.
#
# Usage:
#   ./stop.sh            # stop the gateway (4010) + frontend (5180)
#   GATEWAY_PORT=4010 FRONTEND_PORT=5180 ./stop.sh   # override the ports

# Always run from the project root (where this script lives).
cd "$(dirname "$0")"

# Ports this app uses (defaults match the project; override via env if needed).
GATEWAY_PORT="${GATEWAY_PORT:-4010}"
FRONTEND_PORT="${FRONTEND_PORT:-5180}"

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
stop_port "Gateway " "$GATEWAY_PORT"
stop_port "Frontend" "$FRONTEND_PORT"
echo "Done."
