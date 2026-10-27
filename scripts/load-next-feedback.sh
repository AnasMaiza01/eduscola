#!/usr/bin/env bash
# Load the next unresolved feedback for an interactive Claude session to fix
# (the AutoFeed workflow — see CLAUDE.md "fix next feedback").
#   ./scripts/load-next-feedback.sh [tenant]
# Env: FEEDBACK_ENV=dev|prod picks the stack (gateway, secret and tenant set all come from
#        scripts/lib/feedback-env.mjs — prod's secret is read from the pm2 process, never .env.production).
#        Unset = the old behaviour: GATEWAY_URL (default http://localhost:4010) + AUTH_SECRET from .env.
#      TENANT (or $1, default acme).
set -euo pipefail
cd "$(dirname "$0")/.."

TENANT="${1:-${TENANT:-acme}}"
TENANT="${TENANT//-/_}"   # people type the hyphen form (iteam-university); the id is underscore
FEEDBACK_ENV="${FEEDBACK_ENV:-}"
# FEEDBACK_ENV_PRERESOLVED=1: the caller (the fix-next-feedback hook, which loops over every tenant) already
# resolved this environment once and passes GATEWAY_URL/AUTH_SECRET — skips a pm2 lookup per tenant.
if [ -n "$FEEDBACK_ENV" ] && [ "${FEEDBACK_ENV_PRERESOLVED:-}" != "1" ]; then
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

# Fetch the next queued/pending item and render it (screenshot data URIs are
# written to a file so Claude can Read them instead of flooding the terminal).
curl -sS "$GATEWAY_URL/feedback/next-pending?includePending=true" \
  -H "Authorization: Bearer $TOKEN" \
| TENANT="$TENANT" FEEDBACK_ENV="$FEEDBACK_ENV" node -e '
  const fs = require("fs");
  const path = require("path");
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    const f = (JSON.parse(raw) || {}).feedback;
    if (!f) { console.log("No pending feedback found."); return; }
    console.log("==============================================");
    const envTag = process.env.FEEDBACK_ENV ? `, env: ${process.env.FEEDBACK_ENV}` : "";
    const shown = process.env.TENANT.replace(/_/g, "-");
    console.log(`FEEDBACK #${f.id} (tenant: ${shown}${envTag})`);
    console.log("==============================================\n");
    console.log(`Status: ${f.status}`);
    console.log(`Type: ${f.type}`);
    console.log(`Page URL: ${f.pageUrl ?? "N/A"}`);
    console.log(`Submitted by: ${f.userId ?? "unknown"}`);
    console.log(`Created: ${f.createdAt}\n`);
    console.log("Description:");
    console.log("-".repeat(40));
    console.log(f.description);
    console.log("-".repeat(40) + "\n");
    const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/.exec(f.screenshotUrl ?? "");
    if (m) {
      const dir = path.join(process.cwd(), ".ai-fixer");
      fs.mkdirSync(dir, { recursive: true });
      // env+tenant in the name: ids restart at 1 per tenant, so "feedback-2" would collide across stacks.
      const scope = [process.env.FEEDBACK_ENV, shown].filter(Boolean).join("-");
      const file = path.join(dir, `feedback-${scope}-${f.id}-screenshot.${m[1] === "jpeg" ? "jpg" : m[1]}`);
      fs.writeFileSync(file, Buffer.from(m[2], "base64"));
      console.log(`Screenshot saved to: ${file}`);
      console.log("(use the Read tool to view it)");
    } else if (f.screenshotUrl) {
      console.log(`Screenshot URL: ${f.screenshotUrl}`);
    } else {
      console.log("Screenshot: None");
    }
    console.log("\n==============================================");
    console.log("To update this feedback, run:");
    const pre = process.env.FEEDBACK_ENV ? `FEEDBACK_ENV=${process.env.FEEDBACK_ENV} ` : "";
    console.log(`  ${pre}./scripts/update-feedback.sh ${f.id} fixing ${shown}`);
    console.log(`  ${pre}./scripts/update-feedback.sh ${f.id} resolved ${shown}`);
    console.log("==============================================");
    fs.writeFileSync("/tmp/eduscola_current_feedback", `${f.id} ${process.env.TENANT} ${process.env.FEEDBACK_ENV || ""}\n`);
  });
'
