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

# The health-internships plugin owns its tables (created by its runtime migrations,
# only in tenants where it is installed): compare them against the plugin's own
# Prisma schema, model by model, for the tables this tenant actually has.
health_tables=$(psql "$DATABASE_URL" -v tenant_schema="$tenant_schema" -At -f - <<'SQL'
  SELECT table_name FROM information_schema.tables
   WHERE table_schema = :'tenant_schema'
     AND table_name LIKE 'health\_internships\_\_%'
   ORDER BY table_name
SQL
)
tenant_schema_file="prisma/tenant/schema.prisma"
if [[ -n "$health_tables" ]]; then
  tenant_schema_file=$(mktemp --suffix=.prisma)
  trap 'rm -f "$tenant_schema_file"' EXIT
  # shellcheck disable=SC2086 # table names are word-split on purpose
  { cat prisma/tenant/schema.prisma; node scripts/lib/health-plugin-models.mjs $health_tables; } > "$tenant_schema_file"
fi

npx prisma migrate diff --config prisma/tenant/prisma.config.ts \
  --from-config-datasource --to-schema "$tenant_schema_file" --exit-code
