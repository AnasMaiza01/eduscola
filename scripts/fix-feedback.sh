#!/usr/bin/env bash
#
# Manually queue a feedback item for an AI fix (the same thing the admin
# dashboard's "Fix Now" button does):
#   ./scripts/fix-feedback.sh <feedback-id> [tenant]
#
# Mints a short-lived Admin JWT with AUTH_SECRET from .env and calls the
# gateway. Env: GATEWAY_URL (default http://localhost:4010), TENANT (default
# acme, or pass as $2), AUTH_SECRET (read from .env if unset).
set -euo pipefail

cd "$(dirname "$0")/.."

ID="${1:?usage: fix-feedback.sh <feedback-id> [tenant]}"
TENANT="${2:-${TENANT:-acme}}"
TENANT="${TENANT//-/_}"   # people type the hyphen form (iteam-university)
GATEWAY_URL="${GATEWAY_URL:-http://localhost:4010}"

if [ -z "${AUTH_SECRET:-}" ] && [ -f .env ]; then
  AUTH_SECRET="$(grep -E '^AUTH_SECRET=' .env | head -1 | cut -d= -f2-)"
fi
[ -n "${AUTH_SECRET:-}" ] || { echo "AUTH_SECRET not set (env or .env)"; exit 1; }

TOKEN="$(AUTH_SECRET="$AUTH_SECRET" TENANT="$TENANT" node -e '
  const jwt = require("jsonwebtoken");
  const t = process.env.TENANT;
  console.log(jwt.sign(
    { userId: `ai-fixer-cli`, email: `ai-fixer@${t}.local`, tenantId: t, role: "Admin" },
    process.env.AUTH_SECRET, { algorithm: "HS256", expiresIn: 300 },
  ));
')"

echo "Queueing feedback #$ID for an AI fix (tenant=$TENANT via $GATEWAY_URL)…"
curl -sS -X POST "$GATEWAY_URL/feedback/$ID/fix" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -w '\nHTTP %{http_code}\n'
