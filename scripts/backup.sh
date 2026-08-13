#!/usr/bin/env bash
#
# eduscola2 database backup — pg_dump with daily/weekly/monthly rotation.
# Run daily from cron (on the host):
#   0 2 * * *  /opt/eduscola2/scripts/backup.sh >> /var/log/eduscola-backup.log 2>&1
#
# Restore:  gunzip -c backup.sql.gz | docker compose exec -T postgres \
#              psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
# (Manual, host-side, whole-cluster — deliberately not exposed anywhere in the
# app: a pg_dump of the shared instance covers every tenant + control_plane
# together, so a per-tenant "Restore" button in the UI cannot be made safe.)
#
# Env (from .env.production or the environment):
#   POSTGRES_USER, POSTGRES_DB, BACKUP_DIR (default /var/backups/eduscola),
#   optional S3_BUCKET (uploads via aws cli if set).
set -euo pipefail

POSTGRES_USER="${POSTGRES_USER:-eduscola2_user}"
POSTGRES_DB="${POSTGRES_DB:-eduscola2}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/eduscola}"
COMPOSE="${COMPOSE:-docker compose}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DOW="$(date +%u)"   # 1..7 (Mon..Sun)
DOM="$(date +%d)"   # 01..31

mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly" "$BACKUP_DIR/monthly"

STATUS_FILE="$BACKUP_DIR/status.json"
FILE="$BACKUP_DIR/daily/eduscola-$STAMP.sql.gz"

# Always record an outcome, success or failure — the Administration module's
# Sauvegardes tab is a read-only status view with no trigger of its own, so
# this file is the ONLY way it can know a backup ran or that one failed.
write_status() {
  local status="$1" size=0
  [ -f "$FILE" ] && size=$(stat -c%s "$FILE" 2>/dev/null || stat -f%z "$FILE" 2>/dev/null || echo 0)
  local daily weekly monthly
  daily=$(ls -1 "$BACKUP_DIR/daily/"*.sql.gz 2>/dev/null | wc -l | tr -d ' ')
  weekly=$(ls -1 "$BACKUP_DIR/weekly/"*.sql.gz 2>/dev/null | wc -l | tr -d ' ')
  monthly=$(ls -1 "$BACKUP_DIR/monthly/"*.sql.gz 2>/dev/null | wc -l | tr -d ' ')
  cat > "$STATUS_FILE" <<JSON
{
  "status": "$status",
  "timestamp": "$(date -Iseconds)",
  "file": "$(basename "$FILE")",
  "sizeBytes": $size,
  "retention": { "dailyKept": $daily, "weeklyKept": $weekly, "monthlyKept": $monthly, "dailyMax": 7, "weeklyMax": 4, "monthlyMax": 12 }
}
JSON
}
trap 'write_status "failed"' ERR

echo "[$(date -Iseconds)] dumping $POSTGRES_DB -> $FILE"
$COMPOSE exec -T postgres pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip -9 > "$FILE"

# Promote: Sunday → weekly, 1st of month → monthly.
[ "$DOW" = "7" ] && cp "$FILE" "$BACKUP_DIR/weekly/eduscola-$STAMP.sql.gz"
[ "$DOM" = "01" ] && cp "$FILE" "$BACKUP_DIR/monthly/eduscola-$STAMP.sql.gz"

# Rotation: keep 7 daily, 4 weekly, 12 monthly.
ls -1t "$BACKUP_DIR/daily/"*.sql.gz   2>/dev/null | tail -n +8  | xargs -r rm -f
ls -1t "$BACKUP_DIR/weekly/"*.sql.gz  2>/dev/null | tail -n +5  | xargs -r rm -f
ls -1t "$BACKUP_DIR/monthly/"*.sql.gz 2>/dev/null | tail -n +13 | xargs -r rm -f

# Optional off-site copy to S3.
if [ -n "${S3_BUCKET:-}" ]; then
  echo "[$(date -Iseconds)] uploading to s3://$S3_BUCKET/"
  aws s3 cp "$FILE" "s3://$S3_BUCKET/daily/" --only-show-errors
fi

trap - ERR
write_status "success"
echo "[$(date -Iseconds)] backup complete"
