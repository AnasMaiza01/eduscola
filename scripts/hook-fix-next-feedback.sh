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
# Scans EVERY environment (prod, then dev — feedback arrives on both) and, in each,
# every active tenant of THAT environment's control plane, so a tenant that exists on
# one stack only (lerno_academy: prod) or is created later is never missed. Where the
# stacks live and how to authenticate is scripts/lib/feedback-env.mjs.
#
# Config (optional env): FEEDBACK_TENANTS = space/comma-separated tenant list that
# restricts the scan (applied to each environment). FEEDBACK_ENVS = space/comma-separated
# environments to scan (default: prod dev).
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

# Tenants to scan in one environment: that environment's active tenants from its control
# plane. An explicit FEEDBACK_TENANTS override restricts the scan instead. If the database
# can't be read we fall back to the override or `acme` rather than scanning NONE (which
# would silently swallow every report — the very failure this replaces).
discover_tenants() {
  local env="$1" ids=""
  ids=$(node scripts/lib/feedback-env.mjs tenants "$env" 2>/dev/null | tr '\n' ' ')
  if [ -n "${FEEDBACK_TENANTS:-}" ]; then
    local want=" ${FEEDBACK_TENANTS//,/ } " t out=""
    want="${want//-/_}"   # people type the hyphen form; the ids are underscore
    if [ -z "${ids// /}" ]; then printf '%s' "${want}"; return 0; fi
    for t in $ids; do case "$want" in *" $t "*) out="$out $t" ;; esac; done
    printf '%s' "$out"
    return 0
  fi
  if [ -n "${ids// /}" ]; then printf '%s' "$ids"; else printf '%s' "acme"; fi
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

# 4. Find the first tenant with a pending feedback and load it — prod first, then dev. Each
#    environment's tenant list is discovered dynamically (see discover_tenants).
envs="${FEEDBACK_ENVS:-prod dev}"
envs="${envs//,/ }"
loaded=""
tenant_found=""
env_found=""
scanned=""
for e in $envs; do
  tenants=$(discover_tenants "$e")
  scanned="$scanned $e[${tenants# }]"
  # Resolve the stack ONCE per environment (a pm2 lookup per tenant would eat the hook's timeout).
  resolved=$(node scripts/lib/feedback-env.mjs shell "$e" 2>/dev/null) || { scanned="$scanned(unreachable)"; continue; }
  for t in $tenants; do
    out=$(eval "$resolved"; FEEDBACK_ENV="$e" FEEDBACK_ENV_PRERESOLVED=1 GATEWAY_URL="$GATEWAY_URL" AUTH_SECRET="$AUTH_SECRET" ./scripts/load-next-feedback.sh "$t" 2>&1) || true
    if ! printf '%s' "$out" | grep -qi "No pending feedback found"; then
      loaded="$out"
      tenant_found="$t"
      env_found="$e"
      break 2
    fi
  done
done

# 5. Build the additionalContext and hand it back to the model.
if [ -n "$loaded" ]; then
  ctx="The user asked to 'fix next feedback'. The next unresolved feedback (environment: ${env_found}, tenant: ${tenant_found//_/-}) has been loaded automatically:

${loaded}

Now follow the feedback resolution workflow in CLAUDE.md: view the screenshot if present, mark the item 'fixing', apply a minimal targeted fix (or mark it 'failed' with a reason if it cannot / should not be fixed — e.g. security-unsafe requests), verify with the build/e2e, then mark it 'resolved' with a RESOLUTION_LOG. Run every update-feedback.sh call with FEEDBACK_ENV=${env_found} (the loaded item lives on that stack; the commands above already carry it). The watcher has been stopped; restart it afterward only if it was running."
  msg="AI Fixer: loaded next feedback (${env_found}/${tenant_found//_/-}) into context."
else
  ctx="The user asked to 'fix next feedback', but no unresolved feedback was found. Scanned (environment[tenants]):${scanned//_/-}. (If a gateway isn't running, start it with 'npm run core' + 'npm run gateway'; set FEEDBACK_TENANTS / FEEDBACK_ENVS to change the scan.)"
  msg="AI Fixer: no pending feedback found."
fi

printf '{"systemMessage": %s, "hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": %s}}\n' \
  "$(printf '%s' "$msg" | json_string)" \
  "$(printf '%s' "$ctx" | json_string)"
exit 0
