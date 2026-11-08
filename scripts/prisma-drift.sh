#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/tenant-schema.sh

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | tail -1 | cut -d= -f2-)"
fi
: "${DATABASE_URL:?DATABASE_URL not set (env or .env)}"
tenant_schema="${PRISMA_TENANT_SCHEMA:-t_acme}"
validate_tenant_schema "$tenant_schema"

npx prisma migrate diff --config prisma/control/prisma.config.ts \
  --from-config-datasource --to-schema prisma/control/schema.prisma --exit-code

has_health_tables=$(psql "$DATABASE_URL" -v tenant_schema="$tenant_schema" -At -f - <<'SQL'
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
has_drs_quota_table=$(psql "$DATABASE_URL" -v tenant_schema="$tenant_schema" -At -f - <<'SQL'
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = :'tenant_schema'
       AND table_name = 'health_internships__drs_region_quotas'
  )::int
SQL
)
tenant_schema_file="prisma/tenant/schema.prisma"
if [[ "$has_health_tables" == "1" ]]; then
  tenant_schema_file=$(mktemp --suffix=.prisma)
  plugin_models=$(mktemp)
  trap 'rm -f "$tenant_schema_file" "$plugin_models"' EXIT
  awk -v include_drs="$has_drs_quota_table" '
    /^generator client \{/ || /^datasource db \{/ { skip = 1 }
    skip { if ($0 == "}") skip = 0; next }
    /^model HealthInternshipsDrsRegionQuota \{/ && !include_drs { skip = 1; next }
    { print }
  ' plugins/health-internships/prisma/schema.prisma > "$plugin_models"
  cat prisma/tenant/schema.prisma "$plugin_models" > "$tenant_schema_file"
fi

npx prisma migrate diff --config prisma/tenant/prisma.config.ts \
  --from-config-datasource --to-schema "$tenant_schema_file" --exit-code
