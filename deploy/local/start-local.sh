#!/usr/bin/env bash
# Start the combined EduScola process (gateway + core) from a local env file.
# The file is loaded instead of the repository .env, so a hosted checkout
# cannot lend this process its database.
set -euo pipefail
FILE="${1:-}"
if [[ -z "$FILE" || ! -f "$FILE" ]]; then
  echo "usage: deploy/local/start-local.sh /absolute/path/to/eduscola.env" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
source "$FILE"
set +a
export EDUSCOLA_DEPLOYMENT=local
export EDUSCOLA_ENV_FILE="$FILE"
cd "$(dirname "$0")/../.."
exec npm run local:server
