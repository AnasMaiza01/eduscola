# Off-site backup: setup and recovery

pgBackRest copies the whole PostgreSQL cluster to Cloudflare R2, encrypted before it leaves: weekly full, daily incremental, WAL every 30 s at most. A small agent (`offsite-backup.mjs`) schedules it, copies stored files every 5 minutes, tests a restore every week and publishes the status shown in the backoffice under **Backup & Recovery**. Existing local backups (`scripts/backup.sh`, `deploy/local/`) are unchanged.

`ob` below stands for `/opt/node24/bin/node /root/eduscola2/deploy/backup/offsite-backup.mjs`, run as root.

## Know before activating

- **The backup takes a whole PostgreSQL cluster**, so EduScola must have its own: `deploy/postgres/README.md`, first. `setup` and `init` refuse a cluster that holds another application's database, and one that appears later is reported as critical.
- `setup` turns `archive_mode` on, which needs **one restart of that cluster**; only EduScola disconnects.
- If R2 is unreachable, WAL waits on disk and nothing is blocked. Past `OFFSITE_BACKUP_WAL_QUEUE_MAX_GB` (20) pgBackRest **drops the waiting WAL** so that PostgreSQL does not stop on a full disk. That is reported as critical, a new backup starts by itself, and no moment in between can be restored.
- The free tier (10 GB-month, 1M Class A, 10M Class B, Standard storage only) is per Cloudflare **account**. Nothing here caps the bill: it warns at 80 % and 90 %. Archiving costs 2 Class A requests per WAL file, about 173,000 a month at one file every 30 s. Database and files share the bucket, the 10 GB and the alerts; the page shows each one's part.

## What is protected

| Where | What | How |
|---|---|---|
| PostgreSQL | everything, including templates, archives, student and teacher documents, attachments, logos and signatures, which the application keeps in tables | with the database, same transaction as the rows around them, 30 s |
| Object storage (MinIO) | generated PDFs and reports, all schools | `files` timer, every `OFFSITE_BACKUP_FILES_INTERVAL_MINUTES` (5) |
| Directories | anything listed in `OFFSITE_BACKUP_FILES_DIRS` | same |

A plugin that starts writing to a new **directory** must have it added there: nothing can detect that. A new bucket is reported.

Files are encrypted, compressed and stored once per content; only changes travel, and every snapshot is kept as long as the database backups. If half of the files disappear at once, that is critical and nothing expires until `ob files-accept`. This is not Restic: it does the same with the secret, bucket, scheduler and alerts already in place.

## Activation checklist

1. **Own cluster**: `deploy/postgres/README.md`, finished. **Privacy**: get the schools' agreement, choose the bucket's jurisdiction, and record Cloudflare as a processor.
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
7. In an agreed window: `systemctl restart postgresql@16-eduscola`, then `ob init`.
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

`tenant-export` also writes the school's stored files of the same moment under `files/`.

**One document kept in the database** (template, archive, photo, attachment), from the same isolated restore:
```bash
ob documents-list --from …/one --tenant <id>      # table, column, row and name of each
ob document-export --from …/one --tenant <id> --table t_x.… --column … --row '{"id":"…"}' --to /root/found.pdf
```
Bytes come out as stored: a column the application encrypts stays encrypted.

**Stored files**
```bash
ob files-list --tenant <id> [--time …]
ob files-versions --file <id>/pdf/…/x.pdf          # every content it had, with the --time to use
ob files-restore --to /srv/back --file <id>/pdf/…/x.pdf --time …
ob files-restore --to /srv/back [--tenant <id>] [--time …]
```
Files arrive under `bucket/<name>/` or `dir/<name>/`; put them back with `mc mirror /srv/back/bucket/eduscola-documents <alias>/eduscola-documents`.

**Database and files of the same moment**: `ob restore --to DIR --time … --files` puts the files in `DIR.files`. A file is exact to the last copy before that time (5 minutes). A file first copied just after it is included too, since it may already have existed: a restore can hold a few files too many, never silently too few. One created and deleted between two copies was never stored.

**Whole cluster, in place.** Rewinds every school. Needs the owner's explicit approval.
```bash
ob backup && ob verify          # the verified pre-restore backup; refused without it, valid 2 h
pm2 stop <eduscola2-prod and its workers>; systemctl stop postgresql@16-eduscola
ob restore-production --approve eduscola [--time …]
systemctl start postgresql@16-eduscola && ob backup full
```
The previous data directory is kept as `eduscola.before-restore-…`.

**The server is gone**
1. New server: PostgreSQL 16, pgBackRest (step 3), Node 24, the repository; put back `backup.env` and the PM2 configuration from the password manager. Then the empty cluster:
   ```bash
   pg_createcluster 16 eduscola -p 5433 --locale C.UTF-8 --start-conf auto -- --data-checksums --auth-local=peer --auth-host=scram-sha-256
   install -m 644 deploy/postgres/eduscola.conf /etc/postgresql/16/eduscola/conf.d/   # recovery refuses lower limits
   ```
2. `ob setup --apply`; `systemctl stop postgresql@16-eduscola`; `ob restore-production --approve eduscola`; start PostgreSQL. The empty cluster is recognised and set aside.
3. Restore the files, build and start the application (DEPLOYMENT.md), move the DNS, enable the timers, `ob backup full`.
4. Make sure the old server can never archive to the same bucket again: revoke its R2 token.

Practise this once on a spare machine: only that measures the real RTO.

## Deploys

`deploy.sh` stops before building if backups are unhealthy, and before migrating production until everything committed is off-site; it prints the time to restore to. While the backup is not enabled both only print a notice. Emergency: `SKIP_OFFSITE_BACKUP="reason" ./deploy.sh`.

## Tests

`npm run test:offsite-backup` (Docker, a few minutes, no network): real PostgreSQL 16 and pgBackRest against a **simulated** R2, the move to a dedicated cluster, MinIO behind a proxy that applies R2's equal-part rule. `node --test scripts/offsite-backup.test.mjs`: the rules alone.
