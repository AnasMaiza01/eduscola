# Off-site backup: setup and recovery

pgBackRest copies the whole PostgreSQL cluster to Cloudflare R2, encrypted before it leaves: weekly full, daily incremental, WAL every 30 s at most. A small agent (`offsite-backup.mjs`) schedules it, copies uploaded files, tests a restore every week and publishes the status shown in the backoffice under **Backup & Recovery**. Existing local backups (`scripts/backup.sh`, `deploy/local/`) are unchanged.

`ob` below stands for `/opt/node24/bin/node /root/eduscola2/deploy/backup/offsite-backup.mjs`, run as root.

## Know before activating

- **The backup covers every database of the cluster.** WAL cannot be filtered by database. If other applications share the PostgreSQL server, their data goes to R2 too, and a full or production restore rewinds them too. Either their owners agree, or EduScola moves to its own cluster first.
- `setup` turns `archive_mode` on, which needs **one PostgreSQL restart**; every application of the cluster disconnects.
- If R2 is unreachable, WAL waits on disk and nothing is blocked. Past `OFFSITE_BACKUP_WAL_QUEUE_MAX_GB` (20) pgBackRest **drops the waiting WAL** so that PostgreSQL does not stop on a full disk. That is reported as critical, a new backup starts by itself, and no moment in between can be restored.
- The free tier (10 GB-month, 1M Class A, 10M Class B, Standard storage only) is per Cloudflare **account**. Nothing here caps the bill: it warns at 80 % and 90 %. Archiving costs 2 Class A requests per WAL file, about 173,000 a month at one file every 30 s.

## Activation checklist

1. **Privacy**: list the cluster's databases (`psql -l`), get the owners' agreement, choose the bucket's jurisdiction, and record Cloudflare as a processor.
2. **R2**: create a bucket, class **Standard**, jurisdiction **EU** (it cannot be changed later). No public access, no lifecycle rule except the default abort of incomplete uploads. Create an API token: *Object Read & Write*, **this bucket only**. Set a Cloudflare billing notification.
3. **pgBackRest ≥ 2.59.3**, from apt.postgresql.org (Ubuntu's 2.50 is refused: it can create weak encryption keys):
   ```bash
   apt install -y postgresql-common && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh
   printf 'Package: *\nPin: origin apt.postgresql.org\nPin-Priority: 100\n\nPackage: pgbackrest\nPin: origin apt.postgresql.org\nPin-Priority: 600\n' > /etc/apt/preferences.d/pgbackrest
   apt update && apt install -y pgbackrest
   ```
   The pin keeps PostgreSQL itself on Ubuntu's packages.
4. **Secrets**: `install -D -m 600 deploy/backup/backup.env.example /etc/eduscola-backup/backup.env`, fill it in, set `OFFSITE_BACKUP_ENABLED=true`.
5. **Escrow**: `ob escrow`, then store in a password manager **off this server**: `backup.env`, the application's PM2 configuration (`DATA_ENCRYPTION_KEY` above all: without it the restored personal data stays unreadable), and access to the Cloudflare account. Copy the printed fingerprint into `backup.env`.
6. `ob setup` (prints everything), then `ob setup --apply`.
7. In an agreed window: restart PostgreSQL, then `ob init`.
8. `systemctl daemon-reload && systemctl enable --now eduscola-backup@monitor.timer eduscola-backup@jobs.timer eduscola-backup@files.timer`
9. Deploy the application (backoffice page, alert e-mails), then `ob verify` and check the page shows no alert. That is the first proof against real R2.

To stop: `ob deactivate --apply`, then `OFFSITE_BACKUP_ENABLED=false`. Setting it to false alone makes WAL pile up, and is reported as critical.

## Recovery

Every restore goes to a separate directory, on a private socket, with archiving off. Times need an offset: `2027-01-31T14:05:00+01:00`.

**Look at the past, or undo a mistake**
```bash
ob restore --to /var/lib/eduscola-backup-restore/look --time 2027-01-31T14:05:00+01:00 --start
sudo -u postgres psql -h /var/lib/eduscola-backup-restore/look.work -p 5499 -d eduscola2_prod
ob restore-stop --to /var/lib/eduscola-backup-restore/look --remove
```
Without `--time`: the latest state. A time must be followed by at least one later transaction.

**One school**
```bash
ob restore --to /var/lib/eduscola-backup-restore/one --time … --start
ob tenant-export --from /var/lib/eduscola-backup-restore/one --tenant <id> --to /var/lib/eduscola-backup-restore/one-export
```
This writes `tenant.dump` (its schema and year schemas, already load-tested) and the school's `control_plane` rows as JSON lines to compare by hand. To put it back, with the owner's approval and the school suspended, as the migrator role:
```sql
ALTER SCHEMA t_x RENAME TO t_x_before_restore;   -- each schema listed in the dump
```
then `pg_restore --exit-on-error --no-owner -d "$MIGRATOR_DATABASE_URL" tenant.dump`, re-grant the application role as for a new tenant, check, unsuspend, and drop the renamed schema days later.

**Files**: `ob files-restore --to /srv/files-back [--time …]`, then `mc mirror /srv/files-back <alias>/eduscola-documents`. Use the same `--time` as the database. Any minute of the last day can be restored exactly; before that, one state per hour is kept, so a file created and deleted within the same hour is gone.

**Whole cluster, in place.** Rewinds every database. Needs the owner's explicit approval.
```bash
ob backup && ob verify          # the verified pre-restore backup; refused without it, valid 2 h
pm2 stop <every application using the cluster>; systemctl stop postgresql@16-main
ob restore-production --approve eduscola [--time …]
systemctl start postgresql@16-main && ob backup full
```
The previous data directory is kept as `main.before-restore-…`.

**The server is gone**
1. New server: PostgreSQL 16, pgBackRest (step 3), Node 24, the repository; put back `backup.env` and the PM2 configuration from the password manager.
2. `ob setup --apply`; `systemctl stop postgresql@16-main`; `ob restore-production --approve eduscola`; start PostgreSQL. The package's empty cluster is recognised and set aside.
3. Restore the files, build and start the application (DEPLOYMENT.md), move the DNS, enable the timers, `ob backup full`.
4. Make sure the old server can never archive to the same bucket again: revoke its R2 token.

Practise this once on a spare machine: only that measures the real RTO.

## Deploys

`deploy.sh` stops before building if backups are unhealthy, and before migrating production until everything committed is off-site; it prints the time to restore to. While the backup is not enabled both only print a notice. Emergency: `SKIP_OFFSITE_BACKUP="reason" ./deploy.sh`.

## Tests

`npm run test:offsite-backup` (Docker, a few minutes, no network): real PostgreSQL 16 and pgBackRest against a **simulated** R2, MinIO behind a proxy that applies R2's equal-part rule. `node --test scripts/offsite-backup.test.mjs`: the rules alone.
