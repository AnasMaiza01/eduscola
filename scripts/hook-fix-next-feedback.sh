#!/usr/bin/env bash
#
# UserPromptSubmit hook — when the user's prompt contains "fix next feedback",
# automatically load the next unresolved feedback and inject it into Claude's
# context (so the fix workflow can start immediately). On any other prompt it
# does nothing and adds zero latency beyond a string check.
#
# Wired from .claude/settings.json (hooks.UserPromptSubmit). It reads the hook
# payload as JSON on stdin and emits a JSON object on stdout whose
# hookSpecificOutput.additionalContext is added to the model's context.
#
# Best-effort by design: it must NEVER block the prompt, so every step is
# guarded and the script always exits 0.
#
# Config (optional env): FEEDBACK_TENANTS = space/comma-separated tenant list to
# scan (default "acme"); GATEWAY_URL passes through to the loader scripts.
set -uo pipefail

# Emit a JSON string safely (handles quotes/newlines) using python3, falling
# back to a minimal escaper if python3 is unavailable.
json_string() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys; sys.stdout.write(json.dumps(sys.stdin.read()))'
  else
    # Minimal fallback: escape backslash, double-quote, and newlines.
    local s
    s=$(cat)
    s=${s//\\/\\\\}
    s=${s//\"/\\\"}
    s=${s//$'\n'/\\n}
    printf '"%s"' "$s"
  fi
}

# 1. Read the prompt out of the hook's stdin JSON.
payload=$(cat)
prompt=$(printf '%s' "$payload" | { command -v jq >/dev/null 2>&1 && jq -r '.prompt // empty' || cat; })

# 2. Only act on the trigger phrase (case-insensitive). Otherwise stay silent.
lower=$(printf '%s' "$prompt" | tr '[:upper:]' '[:lower:]')
case "$lower" in
  *"fix next feedback"*) ;;
  *) exit 0 ;;
esac

cd "${CLAUDE_PROJECT_DIR:-$(pwd)}" || exit 0

# 3. Stop the watcher so it doesn't race the interactive fix (ignore if absent).
./scripts/stop-automation.sh >/dev/null 2>&1 || true

# 4. Find the first tenant with a pending feedback and load it.
tenants=${FEEDBACK_TENANTS:-acme}
tenants=${tenants//,/ }
loaded=""
tenant_found=""
for t in $tenants; do
  out=$(./scripts/load-next-feedback.sh "$t" 2>&1) || true
  if ! printf '%s' "$out" | grep -qi "No pending feedback found"; then
    loaded="$out"
    tenant_found="$t"
    break
  fi
done

# 5. Build the additionalContext and hand it back to the model.
if [ -n "$loaded" ]; then
  ctx="The user asked to 'fix next feedback'. The next unresolved feedback (tenant: ${tenant_found}) has been loaded automatically:

${loaded}

Now follow the feedback resolution workflow in CLAUDE.md: view the screenshot if present, mark the item 'fixing', apply a minimal targeted fix (or mark it 'failed' with a reason if it cannot / should not be fixed — e.g. security-unsafe requests), verify with the build/e2e, then mark it 'resolved' with a RESOLUTION_LOG. The watcher has been stopped; restart it afterward only if it was running."
  msg="AI Fixer: loaded next feedback (tenant ${tenant_found}) into context."
else
  ctx="The user asked to 'fix next feedback', but no unresolved feedback was found for tenant(s): ${tenants}. (If the gateway isn't running, start it with 'npm run core' + 'npm run gateway', or set FEEDBACK_TENANTS to scan other tenants.)"
  msg="AI Fixer: no pending feedback found."
fi

printf '{"systemMessage": %s, "hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": %s}}\n' \
  "$(printf '%s' "$msg" | json_string)" \
  "$(printf '%s' "$ctx" | json_string)"
exit 0
