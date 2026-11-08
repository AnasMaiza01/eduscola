#!/usr/bin/env bash
#
# Fan out the Prisma tenant migrations (prisma/tenant/migrations) to every
# tenant schema. Reads the tenant list from control_plane.tenants and runs
# `prisma migrate deploy` once per schema — the ?schema= connection parameter
# (via PRISMA_TENANT_SCHEMA, see prisma/env.ts) pins each run to one tenant.
#
# Usage: scripts/prisma-migrate-tenants.sh [tenant_id ...]
#   With no arguments, migrates every active tenant.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/tenant-schema.sh

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | tail -1 | cut -d= -f2-)"
fi
: "${DATABASE_URL:?DATABASE_URL not set (env or .env)}"

query_tenant() {
  local schema="$1"
  psql "$DATABASE_URL" -v tenant_schema="$schema" -At -f -
}

if [[ $# -gt 0 ]]; then
  schemas=()
  for t in "$@"; do
    schema="t_${t}"
    validate_tenant_schema "$schema"
    schemas+=("$schema")
  done
else
  mapfile -t schemas < <(psql "$DATABASE_URL" -Atc \
    "SELECT schema_name FROM control_plane.tenants WHERE status = 'active' ORDER BY id")
fi

for schema in "${schemas[@]}"; do validate_tenant_schema "$schema"; done

if [[ ${#schemas[@]} -eq 0 ]]; then
  echo "No tenant schemas to migrate."
  exit 0
fi

for schema in "${schemas[@]}"; do
  # Tenants provisioned (or re-provisioned by the e2e suites) through the
  # runtime plugin-manifest path have some/all tables but no _prisma_migrations
  # ledger. Align them to the template additively, then record the baseline —
  # a bare `migrate deploy` would fail trying to re-create existing tables.
  needs_baseline=$(query_tenant "$schema" <<'SQL'
    SELECT (EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = :'tenant_schema' AND table_name <> '_prisma_migrations')
       AND NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema = :'tenant_schema' AND table_name = '_prisma_migrations'))::int
SQL
)
  if [[ "$needs_baseline" == "1" ]]; then
    echo "==> aligning ${schema} to the tenant template (no Prisma ledger found)"
    align_sql=$(mktemp)
    alignment_schema="prisma/tenant/schema.prisma"
    has_health_tables=$(query_tenant "$schema" <<'SQL'
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
         WHERE table_schema = :'tenant_schema'
           AND table_name IN (
             'health_internships__hospital',
             'health_internships__hospital_department',
             'health_internships__student_clearance',
             'health_internships__drs_region_quotas'
           )
      )::int
SQL
)
    has_drs_quota_table=$(query_tenant "$schema" <<'SQL'
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
         WHERE table_schema = :'tenant_schema'
           AND table_name = 'health_internships__drs_region_quotas'
      )::int
SQL
)
    if [[ "$has_health_tables" == "1" ]]; then
      alignment_schema=$(mktemp --suffix=.prisma)
      plugin_models=$(mktemp)
      awk -v include_drs="$has_drs_quota_table" '
        /^generator client \{/ || /^datasource db \{/ { skip = 1 }
        skip { if ($0 == "}") skip = 0; next }
        /^model HealthInternshipsDrsRegionQuota \{/ && !include_drs { skip = 1; next }
        { print }
      ' plugins/health-internships/prisma/schema.prisma > "$plugin_models"
      cat prisma/tenant/schema.prisma "$plugin_models" > "$alignment_schema"
      rm -f "$plugin_models"
    fi
    PRISMA_TENANT_SCHEMA="$schema" npx prisma migrate diff \
      --config prisma/tenant/prisma.config.ts \
      --from-config-datasource --to-schema "$alignment_schema" \
      --script -o "$align_sql"
    safe_align_sql=$(mktemp)
    node scripts/prisma-align-preserve-drops.mjs < "$align_sql" > "$safe_align_sql"
    mv "$safe_align_sql" "$align_sql"
    if grep -qiE '^\s*(DROP|ALTER TABLE .* DROP)' "$align_sql"; then
      echo "!!  ${schema} has objects not in the template; refusing to auto-align." >&2
      echo "!!  Review: ${align_sql}" >&2
      exit 1
    fi
    PRISMA_TENANT_SCHEMA="$schema" npx prisma db execute \
      --config prisma/tenant/prisma.config.ts --file "$align_sql"
    rm -f "$align_sql"
    if [[ "$alignment_schema" != "prisma/tenant/schema.prisma" ]]; then
      rm -f "$alignment_schema"
    fi
    PRISMA_TENANT_SCHEMA="$schema" npx prisma migrate resolve --applied 0_init \
      --config prisma/tenant/prisma.config.ts
  fi
  echo "==> prisma migrate deploy → ${schema}"
  PRISMA_TENANT_SCHEMA="$schema" npx prisma migrate deploy --config prisma/tenant/prisma.config.ts
done

echo "✓ Prisma tenant migrations deployed to ${#schemas[@]} schema(s)."
