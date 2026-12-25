#!/bin/sh
# Installed by `offsite-backup.mjs setup` as /usr/local/lib/eduscola-backup/pgbackrest.
# Runs pgBackRest with the credentials of /etc/eduscola-backup/backup.env, which
# PostgreSQL's archive_command cannot see otherwise. Never prints them.
ENV_FILE=/etc/eduscola-backup/backup.env
[ -r "$ENV_FILE" ] || { echo "eduscola-backup: $ENV_FILE is not readable" >&2; exit 1; }
set -a
. "$ENV_FILE"
set +a
# Failing (rather than succeeding) keeps the WAL until `deactivate` is run: nothing leaves, nothing is lost.
[ "$OFFSITE_BACKUP_ENABLED" = true ] || { echo "eduscola-backup: disabled, nothing uploaded" >&2; exit 1; }
case " $* " in
  *" archive-push "*) ;;
  *) exec /usr/bin/pgbackrest "$@" ;;
esac
out=$(/usr/bin/pgbackrest "$@" 2>&1)
code=$?
[ -z "$out" ] || printf '%s\n' "$out" >&2
case "$out" in
  *"dropped WAL file"*) date -u +%Y-%m-%dT%H:%M:%SZ > /var/spool/pgbackrest/wal-dropped ;;
esac
exit $code
