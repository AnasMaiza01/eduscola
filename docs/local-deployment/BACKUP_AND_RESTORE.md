# Backup and restore

One local installation. The scripts refuse to run unless `EDUSCOLA_DEPLOYMENT=local`, and they refuse database name `eduscola2_prod`. They were exercised by `npm run e2e:local-deployment` against `eduscola2_local_phase1` only. They were not pointed at `eduscola2` or `eduscola2_prod`.

Customer backups are written under `LOCAL_DATA_DIR/backups/`, which is outside the application directory when `EDUSCOLA_INSTALL_DIR` is set. The e2e checked that the printed backup path started with its temporary data directory and did not start with `process.cwd()`.

## Tools

`pg_dump` and `pg_restore` must be on `PATH`. On this machine:

```text
pg_dump (PostgreSQL) 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)
```

`pg_restore` was present at `/usr/bin/pg_restore`. The scripts do not embed a database URL. They read `DATABASE_URL` and `LOCAL_DATA_DIR` from the environment. Load the local env file first (`EDUSCOLA_ENV_FILE` or `source` it). Do not print that URL.

## Backup

```bash
export EDUSCOLA_DEPLOYMENT=local
export EDUSCOLA_ENV_FILE=/var/lib/eduscola/eduscola.env
set -a
source "$EDUSCOLA_ENV_FILE"
set +a
node deploy/local/backup.mjs
```

The last line of stdout is the backup directory:

```text
/var/lib/eduscola/backups/<timestamp>
```

Contents:

| File | Contents |
|---|---|
| `database.dump` | `pg_dump --format=custom --no-owner` of the database named by `DATABASE_URL`. |
| `files/` | Copy of `LOCAL_FILES_DIR` or `LOCAL_DATA_DIR/files`, when that directory exists. |
| `manifest.json` | `createdAt`, database name, and whether `files/` was copied. No secrets. |

Stop writes, or accept a crash-consistent dump, before running this on a live school. The script does not lock out the application.

## Restore

Restore replaces the database named by `DATABASE_URL` and replaces the local files directory. `--yes` is required.

```bash
node deploy/local/restore.mjs --from /var/lib/eduscola/backups/<timestamp> --yes
```

`pg_restore` is invoked with `--clean --if-exists --no-owner --no-privileges`. A non-zero exit is fatal only when stderr matches a connection failure, an authentication failure, `database … does not exist`, or `FATAL`. `pg_restore --clean` often exits non-zero because an object was not there to drop; those warnings are printed and the script still exits 0. The e2e required both exit 0 and that the deleted student row and the deleted file came back.

The files copy deletes `LOCAL_DATA_DIR/files` (or `LOCAL_FILES_DIR`) and copies the backup's `files/` tree in its place. Job JSON under `LOCAL_DATA_DIR/jobs` is not inside the dump. It lives on disk beside the database. The e2e left the job directory in place across restore and checked that the finished job file was still there after a process restart. A machine restore that should include jobs must copy `LOCAL_DATA_DIR/jobs` as well, or restore a full copy of `LOCAL_DATA_DIR`.

Take the application offline before restore. Restoring under a running server will race with open connections.

## What the isolated test did

1. Signed in, created a student, uploaded a file, and finished one email job (`transported: false`, log-only mail).
2. Ran `backup.mjs` and checked the destination was under the data directory.
3. Deleted the student row in `t_local_school.students__student` and removed the files directory.
4. Ran `restore.mjs --yes` (exit 0).
5. Closed the process, booted it again on the same database and data directory, signed in, listed the student, downloaded the file, and read the finished job.

## Not included

Replication, point-in-time recovery, and a scheduled backup service. An operator can schedule `node deploy/local/backup.mjs` with Task Scheduler or cron. The installer that would register that schedule is out of scope.
