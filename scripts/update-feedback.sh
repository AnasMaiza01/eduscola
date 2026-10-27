#!/usr/bin/env bash
# Update a feedback's status (the AutoFeed workflow — see CLAUDE.md).
#   ./scripts/update-feedback.sh <feedback_id> <status> [tenant]
# Statuses: pending, analyzing, fixing, resolved, failed.
# With no id, falls back to the one saved by load-next-feedback.sh.
# Env: FEEDBACK_ENV=dev|prod picks the stack (see load-next-feedback.sh; load-next-feedback.sh
# saves it with the id, so a no-argument call updates the same stack it loaded from).
# Unset = the old behaviour: GATEWAY_URL (default http://localhost:4010), AUTH_SECRET (from .env).
# RESOLUTION_LOG (optional note stored on the record).
set -euo pipefail
cd "$(dirname "$0")/.."

FEEDBACK_ID="${1:-}"
NEW_STATUS="${2:-}"
TENANT="${3:-${TENANT:-}}"
if [ -z "$FEEDBACK_ID" ] && [ -f /tmp/eduscola_current_feedback ]; then
  read -r FEEDBACK_ID SAVED_TENANT SAVED_ENV < /tmp/eduscola_current_feedback
  TENANT="${TENANT:-$SAVED_TENANT}"
  FEEDBACK_ENV="${FEEDBACK_ENV:-${SAVED_ENV:-}}"
  echo "Using saved feedback ID: $FEEDBACK_ID (tenant: $TENANT${FEEDBACK_ENV:+, env: $FEEDBACK_ENV})"
fi
TENANT="${TENANT:-acme}"
TENANT="${TENANT//-/_}"   # people type the hyphen form (iteam-university); the id is underscore

if [ -z "$FEEDBACK_ID" ] || [ -z "$NEW_STATUS" ]; then
  echo "Usage: $0 <feedback_id> <status> [tenant]"
  echo "Status can be: pending, analyzing, fixing, resolved, failed"
  exit 1
fi

case "$NEW_STATUS" in
  pending|analyzing|fixing|resolved|failed) ;;
  *)
    echo "Invalid status: $NEW_STATUS"
    echo "Valid statuses: pending, analyzing, fixing, resolved, failed"
    exit 1
    ;;
esac

FEEDBACK_ENV="${FEEDBACK_ENV:-}"
if [ -n "$FEEDBACK_ENV" ]; then
  eval "$(node scripts/lib/feedback-env.mjs shell "$FEEDBACK_ENV")" || { echo "cannot resolve FEEDBACK_ENV=$FEEDBACK_ENV"; exit 1; }
fi
GATEWAY_URL="${GATEWAY_URL:-http://localhost:4010}"

if [ -z "${AUTH_SECRET:-}" ] && [ -f .env ]; then
  AUTH_SECRET="$(grep -E '^AUTH_SECRET=' .env | head -1 | cut -d= -f2-)"
fi
[ -n "${AUTH_SECRET:-}" ] || { echo "AUTH_SECRET not set (env or .env)"; exit 1; }

TOKEN="$(AUTH_SECRET="$AUTH_SECRET" TENANT="$TENANT" node -e '
  const jwt = require("jsonwebtoken");
  const t = process.env.TENANT;
  console.log(jwt.sign(
    { userId: "ai-fixer-cli", email: `ai-fixer@${t}.local`, tenantId: t, role: "Admin" },
    process.env.AUTH_SECRET, { algorithm: "HS256", expiresIn: 300 },
  ));
')"

BODY="$(NEW_STATUS="$NEW_STATUS" node -e '
  const body = { status: process.env.NEW_STATUS };
  if (process.env.RESOLUTION_LOG) body.resolutionLog = process.env.RESOLUTION_LOG;
  console.log(JSON.stringify(body));
')"

RESPONSE="$(curl -sS -X PATCH "$GATEWAY_URL/feedback/$FEEDBACK_ID/status" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "$BODY")"

echo "$RESPONSE" | node -e '
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    try {
      const data = JSON.parse(raw);
      if (data.feedback) console.log(`Feedback #${data.feedback.id} updated to: ${data.feedback.status}`);
      else if (data.message) console.log(`Error: ${data.message}`);
      else console.log("Update completed");
    } catch { console.log("Response received"); }
  });
'

if [ "$NEW_STATUS" = "resolved" ] || [ "$NEW_STATUS" = "failed" ]; then
  rm -f /tmp/eduscola_current_feedback
  echo ""
  echo "Run ${FEEDBACK_ENV:+FEEDBACK_ENV=$FEEDBACK_ENV }./scripts/load-next-feedback.sh ${TENANT//_/-} to get the next feedback"
fi
