#!/usr/bin/env bash
# Sync the `eduscola.net-tenants` SAN certificate with the live tenant list.
#
# WHY THIS EXISTS: tenant subdomains ({slug}.eduscola.net) are served by a
# wildcard nginx vhost, but the TLS cert is NOT a wildcard — eduscola.net's DNS
# lives at o2switch, which certbot cannot drive for the DNS-01 challenge a
# wildcard cert requires. Instead one SAN certificate enumerates every tenant's
# slug host and renews over plain HTTP-01 (the wildcard DNS record makes every
# slug host reach this box's webroot). Registration is self-service, so new
# tenants appear at any time: this script (cron, hourly) diffs the ACTIVE
# tenant slugs against the cert's SANs and re-issues only when they differ.
#
# The slug is the hostname-safe form of the tenant code (`_` → `-`,
# tenantSlugFromCode in packages/contracts/src/registration.ts): public CAs
# refuse underscores in certificate names, which is the whole reason slugs
# exist. Suspended tenants keep their host (their sign-in page must still load
# to say so); only soft-DELETED tenants are dropped.
#
# Safe by construction: no tenant data is read beyond the id column, certbot
# no-ops when the SAN set already matches, and a failed issuance leaves the
# existing cert in place untouched.
set -euo pipefail

CERT_NAME=eduscola.net-tenants
DOMAIN=eduscola.net
WEBROOT=/var/www/eduscola.net
DB=eduscola2_prod
CERT_PEM="/etc/letsencrypt/live/$CERT_NAME/cert.pem"

# Active (non-deleted) tenant slugs, hostname-validated. A slug that is not a
# valid DNS label (defensive — registration forbids these shapes) is skipped
# loudly rather than poisoning the whole issuance.
# The database has its own PostgreSQL cluster once isolated (deploy/postgres): follow the application's address.
PG_PORT="${EDUSCOLA_PG_PORT:-$(node -e 'process.stdout.write(new URL(require("/root/eduscola2-prod.config.cjs").apps.find((a) => a.name === "eduscola2-prod").env.DATABASE_URL).port)' 2>/dev/null || true)}"
# Assigned first, so that a failed query stops the script instead of reading as "no tenants".
rows=$(sudo -u postgres psql -p "${PG_PORT:-5432}" -d "$DB" -tAc \
  "SELECT replace(id, '_', '-') FROM control_plane.tenants WHERE deleted_at IS NULL ORDER BY 1")
mapfile -t slugs < <(printf '%s' "$rows")

desired=()
for s in "${slugs[@]}"; do
  if [[ "$s" =~ ^[a-z][a-z0-9-]{0,61}[a-z0-9]$ || "$s" =~ ^[a-z]$ ]]; then
    desired+=("$s.$DOMAIN")
  else
    echo "WARN: tenant slug '$s' is not a valid hostname label — skipped" >&2
  fi
done

if [ "${#desired[@]}" -eq 0 ]; then
  echo "no tenants — nothing to do"
  exit 0
fi
if [ "${#desired[@]}" -gt 100 ]; then
  echo "ERROR: ${#desired[@]} tenant hosts exceed Let's Encrypt's 100-SAN limit — split the cert" >&2
  exit 1
fi

# Current SANs (empty when the cert does not exist yet).
current=""
if [ -f "$CERT_PEM" ]; then
  current=$(openssl x509 -in "$CERT_PEM" -noout -ext subjectAltName 2>/dev/null \
    | tr ',' '\n' | sed -n 's/.*DNS://p' | sort)
fi
wanted=$(printf '%s\n' "${desired[@]}" | sort)

if [ "$current" = "$wanted" ]; then
  echo "cert already covers all ${#desired[@]} tenant hosts — nothing to do"
  exit 0
fi

echo "updating $CERT_NAME: $(comm -13 <(echo "$current") <(echo "$wanted") | tr '\n' ' ')"
args=()
for d in "${desired[@]}"; do args+=(-d "$d"); done
certbot certonly --webroot -w "$WEBROOT" --cert-name "$CERT_NAME" \
  "${args[@]}" --non-interactive --agree-tos --expand \
  --deploy-hook "systemctl reload nginx"
echo "done"
