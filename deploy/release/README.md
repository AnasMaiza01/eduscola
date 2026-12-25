# Releases: what production runs

Production runs a **release**: one commit, built in `/root/eduscola-prod/releases/<id>` with its own dependencies. `/root/eduscola-prod/current` points at the one in use. Nobody edits there. The development checkout only provides commits.

Until `adopt` has been done, production runs straight from `/root/eduscola/eduscola2` (through the link `/root/eduscola2`): the application, its four workers and the hourly certificate job. Every saved edit goes live at the next restart or crash, and dev's `.env` supplies 19 of production's settings.

`rel` below stands for `/opt/node24/bin/node deploy/release/release.mjs`, run as root in the checkout.

## Moving production over, once

```bash
cd /root/eduscola/eduscola2
rel check                     # lists what still depends on a checkout; read-only
rel build HEAD                # makes a release; production does not notice
rel activate <id>
rel adopt                     # shows what would change
rel adopt --apply             # writes three files, keeps the old ones in /root/eduscola-prod/before-adopt; restarts nothing
```
Then, in an agreed window (EduScola is down for about as long as a normal restart):
```bash
pm2 delete eduscola2-prod eduscola2-prod-worker-email eduscola2-prod-worker-pdf eduscola2-prod-worker-import eduscola2-prod-worker-report
pm2 start /root/eduscola2-prod.config.cjs && curl -fsS --retry 60 --retry-delay 4 --retry-all-errors http://127.0.0.1:4020/health
rel check && pm2 save
```
- `delete` and `start`, not `restart`: PM2 keeps an application's folder across restarts.
- `adopt` also writes down settings that exist only in PM2's memory. `YEAR_SCHEMAS=true` is one: losing it would break the schools whose data is split by year.
- The release must be of the code production already runs. New code goes through `./deploy.sh`, which also migrates.

To undo: copy the files back from `before-adopt`, then `pm2 delete …` and `pm2 start …` again.

## Afterwards

- **Deploy**: `./deploy.sh` in the checkout, as before. It builds a release from the last commit, continues inside it, switches `current` just before the restart, and keeps three releases. Uncommitted changes are left out, and counted on screen. Dev's database is no longer migrated by a deployment: run `npm run prisma:migrate` for it.
- **Go back**: `rel rollback`, then `rel rollback --apply`. Code and web pages only; migrations stay.
- **Change a production setting**: `/root/eduscola2-prod.config.cjs` or `/root/.config/eduscola2/production.env`, never the checkout's `.env`.
