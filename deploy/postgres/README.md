# EduScola's own PostgreSQL cluster

Moves `eduscola2_prod` from the shared server (`16/main`, port 5432) to a cluster of its own on the same machine: `16/eduscola`, port 5433, `/var/lib/postgresql/16/eduscola`, service `postgresql@16-eduscola`, new passwords. The other applications and the dev database stay where they are and are not restarted.

`iso` below stands for `/opt/node24/bin/node /root/eduscola-prod/current/deploy/postgres/isolate.mjs`, run as root. Production must already run from releases (`deploy/release/README.md`). Nothing changes without `--apply` or `--approve eduscola2_prod`.

Kept: every schema, row, sequence, large object, extension, owner, permission, default privilege, role attribute and per-role or per-database setting. The copy is compared with the original (every row's hash, every sequence, every definition) before anyone can connect to it. One difference, and the old database reopens unchanged.

Not kept: role passwords (replaced on purpose), and superuser rights, which no application role needs.

## Before (no interruption)

```bash
iso assess              # read-only
iso prepare --apply     # creates the cluster and its roles; passwords in /var/lib/eduscola-pg-isolation, root only
iso rehearse            # copies the live database, compares, deletes the copy, prints the time
```
The rehearsal puts a few seconds of load on the live server. Continue only if it says *identical*.

Then take the encrypted backup and copy it off this server: "Immediate backup" in `deploy/backup/README.md`. `cutover` refuses to start without one that was restored successfully, confirmed as copied, and less than a day old.

## The move (agreed window; EduScola is down, other applications are not)

```bash
C="--config /root/eduscola2-prod.config.cjs --config /root/.config/eduscola2/migrator-url"
pm2 stop eduscola2-prod eduscola2-prod-worker-email eduscola2-prod-worker-pdf eduscola2-prod-worker-import eduscola2-prod-worker-report
iso cutover --approve eduscola2_prod
iso repoint $C                      # shows what would change: 1 address in each file
iso repoint $C --apply              # keeps a copy of each file beside it
pm2 startOrRestart /root/eduscola2-prod.config.cjs --update-env
```
The hourly certificate job follows the application's address by itself.

Check: sign in to two schools, open a document, save something. Then `pm2 save`.

Anything still using the old address now fails instead of reading old data, because the old database is closed and renamed `eduscola2_prod_moved_…`. The reporting scripts that use `psql` directly take `--port 5433` or `EDUSCOLA_PG_PORT=5433`.

## Going back

Stop the application first, as above. Then:

| Situation | Command |
|---|---|
| `cutover` stopped with an error | nothing: the old database is already open again |
| Moved, nothing written since | `iso abort --approve eduscola2_prod` (refuses if anything was written) |
| Moved and used, even for days | `iso rollback --approve eduscola2_prod`: the same verified copy, backwards, with everything written since |
| Power loss or kill during a move | `iso recover`, then start again |

After `abort` or `rollback`: `iso repoint $C --back --apply`, `pm2 startOrRestart … --update-env`. Off-site backups follow the dedicated cluster only: after going back, `ob deactivate --apply`.

## Afterwards

- Set up the off-site backup: `deploy/backup/README.md`.
- The old copy takes disk space and holds personal data. Drop it once an off-site backup has been restored and verified: that is the owner's decision, by hand. A copy that a rollback set aside on the dedicated cluster is included in its backups until then.
- The files `*.before-isolation-*` hold the old passwords: delete them at the same time.
