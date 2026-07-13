#!/usr/bin/env bash
# Load the next unresolved feedback for an interactive Claude session to fix
# (the AutoFeed workflow — see CLAUDE.md "fix next feedback").
#   ./scripts/load-next-feedback.sh [tenant]
# Env: GATEWAY_URL (default http://localhost:4010), TENANT (or $1, default acme),
#      AUTH_SECRET (read from .env if unset).
set -euo pipefail
cd "$(dirname "$0")/.."

TENANT="${1:-${TENANT:-acme}}"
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
| TENANT="$TENANT" node -e '
  const fs = require("fs");
  const path = require("path");
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  process.stdin.on("end", () => {
    const f = (JSON.parse(raw) || {}).feedback;
    if (!f) { console.log("No pending feedback found."); return; }
    console.log("==============================================");
    console.log(`FEEDBACK #${f.id} (tenant: ${process.env.TENANT})`);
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
      const file = path.join(dir, `feedback-${f.id}-screenshot.${m[1] === "jpeg" ? "jpg" : m[1]}`);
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
    console.log(`  ./scripts/update-feedback.sh ${f.id} fixing ${process.env.TENANT}`);
    console.log(`  ./scripts/update-feedback.sh ${f.id} resolved ${process.env.TENANT}`);
    console.log("==============================================");
    fs.writeFileSync("/tmp/eduscola_current_feedback", `${f.id} ${process.env.TENANT}\n`);
  });
'
