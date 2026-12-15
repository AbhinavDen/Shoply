# Scheduled Shoply practice data

Standalone Node.js scripts insert synthetic data directly into **shoply_bi**.
They do not start the API, import its configuration, enqueue emails, or call payment
or shipping providers. The app currently uses this database, so generated records
will be visible in its admin screens. These scripts simulate analytics activity;
they do not exercise checkout or reserve/decrement real inventory.

Defaults are 10 new customers and approximately 100 orders per Stockholm business
day (80–120, deterministically varied). Customers receive one address. Orders have
1–3 items, with 1–2 units per item, using current active catalog prices in integer
SEK minor units. Existing catalog, inventory and baseline users are untouched.
Customers are selected only from simulator-owned accounts, including returning
customers from previous generated days. No carts, reviews, browsing events,
authentication sessions or Braintree customer records are generated.

About 6% of orders have a declined synthetic payment and expire after 15 minutes;
about 4% are paid and refunded/cancelled the following day. Other orders are paid,
ship the following day and deliver three days after purchase. These are scenario
probabilities, not guaranteed percentages in a small batch. Payment/shipping
references include `sim-`, and provider status is `SIMULATED`. Do not submit these
references to provider APIs. An isolated simulation operator account supplies the
required admin actor references for shipping/delivery. It and all synthetic
customers have `.invalid` email addresses and valid Argon2 hashes of unknown,
discarded random passwords; no password or session is issued.

## Files and ownership

- `generate-daily.js`: one transaction per date, including its completion marker.
- `cleanup.js`: small committed deletion batches, then ordinary vacuum/analyze.
- `common.js`: dedicated config, calendar handling and shared database lock.
- `schema.sql`: separate ownership ledger; install as database owner, outside app migrations.
- `grants.sql`: explicit privileges for a dedicated runtime database role.
- `.env.example`: all settings, independent of the application's `.env`.
- `deploy/systemd/`: service/timer templates, relative to repository root.

Generation and cleanup share a session advisory lock. If another process holds
it, the new process fails instead of overlapping. Services retry after five
minutes, at most three starts per hour. A failed date rolls back completely and
can be retried. Completed run markers survive cleanup, preventing accidental
regeneration of expired data. Configuration changes apply only to new dates.

## One-time VPS setup (not performed automatically)

Use Node.js 24 and PostgreSQL 18. Place a reviewed checkout at
`/opt/shoply-simulation`, owned by the deployment administrator and readable by
the service account. Install backend production dependencies from the lockfile:

```bash
cd /opt/shoply-simulation
npm ci --omit=dev --workspace backend --include-workspace-root=false
sudo install -d -m 0755 /opt/shoply-simulation/bin
sudo install -m 0755 "$(command -v node)" /opt/shoply-simulation/bin/node
sudo useradd --system --no-create-home --shell /usr/sbin/nologin shoply-simulation
```

Use an existing administrator shell connected specifically to `shoply_bi` in
the `shoply-bi-postgres` container. Confirm the database name first, then create
the role and set its password using psql's interactive prompt:

```sql
SELECT current_database();
CREATE ROLE shoply_simulator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
\password shoply_simulator
```

From the reviewed checkout, install the ledger and grants without exposing a
database password in shell arguments:

```bash
docker exec -i shoply-bi-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d shoply_bi < backend/scripts/simulation/schema.sql
docker exec -i shoply-bi-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d shoply_bi < backend/scripts/simulation/grants.sql
sudo install -o root -g shoply-simulation -m 0640 backend/scripts/simulation/.env.example /etc/shoply-simulation.env
sudoedit /etc/shoply-simulation.env
```

Set a fresh database password and set `SIMULATION_START_DATE` to the first date
you want generated. Host `127.0.0.1`, port `5433`, targets the existing loopback
mapping. Do not copy application credentials. The role has no catalog/inventory
write grants, DDL, or TRUNCATE grants. It has table-level DML on the generated
entities, not row-level isolation; protect its credentials accordingly. The code
uses the ledger to scope writes/deletes. `MAINTAIN` permits ordinary vacuuming.

Validate the schema, credentials and insert logic with a rollback-only preview
before enabling the services. Node's env-file option reads the dedicated config;
do not `source` the file in a shell:

```bash
sudo -u shoply-simulation /opt/shoply-simulation/bin/node --env-file=/etc/shoply-simulation.env backend/scripts/simulation/generate-daily.js --dry-run
sudo -u shoply-simulation /opt/shoply-simulation/bin/node --env-file=/etc/shoply-simulation.env backend/scripts/simulation/cleanup.js --dry-run
sudo install -o root -g root -m 0644 deploy/systemd/shoply-simulation-* /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/shoply-simulation-*.service /etc/systemd/system/shoply-simulation-*.timer
sudo systemctl daemon-reload
sudo systemctl enable --now shoply-simulation-generate.timer shoply-simulation-cleanup.timer
```

The systemd `EnvironmentFile` and Node env-file both support simple `KEY=value`
settings. Use a single-quoted value for a password containing spaces or `#`, and
avoid multiline values. No secrets are stored in the repository or service units.
Check `/opt/shoply-simulation/bin/node --version` before installation. The services
use this dedicated runtime rather than requiring a global Node installation.
It can also be bundled with Linux dependencies from the existing pinned backend
image, avoiding a host-wide Node/npm installation. Refresh that runtime and its
dependencies together when updating the deployment. Keep the checkout outside `/home` because the
units use `ProtectHome=true`. The system account does not need Docker access.

## Schedules and manual runs

Generation runs at **00:15 Europe/Stockholm** and fills missing dates from
`SIMULATION_START_DATE` through yesterday. An explicit `--date YYYY-MM-DD` selects
one completed business day; today/future dates and dates before the configured
start are rejected. A backlog over `SIMULATION_MAX_CATCHUP_DAYS` fails with an
instruction to process explicit dates or increase the limit. Set the start date
deliberately to avoid an unintended large historical backfill.

Cleanup runs on the **first day of each month at 03:00 Europe/Stockholm**. Both
timers are persistent: a missed firing is triggered when reactivated. The daily
script itself finds missing dates; systemd does not replay every missed day.
Stockholm timezone handling includes daylight-saving changes.

```bash
sudo systemctl start shoply-simulation-generate.service
sudo systemctl start shoply-simulation-cleanup.service
systemctl list-timers 'shoply-simulation-*'
journalctl -u shoply-simulation-generate.service -n 50 --no-pager
journalctl -u shoply-simulation-cleanup.service -n 50 --no-pager
```

For a selected date, from the checkout:

```bash
sudo -u shoply-simulation /opt/shoply-simulation/bin/node --env-file=/etc/shoply-simulation.env backend/scripts/simulation/generate-daily.js --date 2026-12-15 --dry-run
```

Logs are JSON counts/dates, including failed database error codes, never SQL
parameters or database error details. Systemd reports failed services; no external
alert integration is configured. A generation dry run rolls each day back, so
previews across multiple dates do not accumulate returning customers/lifecycles.
Cleanup dry runs preview all eligible batches in one transaction and roll back;
use them off-peak if the expired dataset becomes large. Normal cleanup commits
each small batch so already completed batches survive interruption.

## Retention and space

Cleanup removes simulator-owned purchases dated **strictly before today minus
90 days**, plus their items, payments and cancellation records. It then removes
old simulator customers only if they have no remaining purchases or other app
activity. The operator stays. With a monthly schedule, some data can remain about
120 days before its next cleanup opportunity.

Purchases with reviews, shipment corrections, extra payment/item/cancellation
records, or an externally changed order timestamp/provider marker are retained.
Customers referenced by sessions, carts, tokens, preferences, reviews, additional
addresses or other orders are retained. The next cleanup retries them. Unknown
restricting foreign keys cause a batch to fail and roll back, rather than being
disabled. Review cleanup guards whenever application foreign keys are changed.
Never delete by an email prefix or broad date condition alone. Existing baseline
data (about 1.65 GB) is not enrolled in the ledger or automatically deleted.

At these defaults, budget roughly 5–10 MB/month of new table/index data, then
measure actual growth; WAL, backups and logs are additional. Monthly cleanup
mostly makes space reusable inside PostgreSQL. It does **not** promise lower OS
disk usage. `VACUUM (ANALYZE, TRUNCATE FALSE)` avoids tail-truncation locks; there is
no automatic `VACUUM FULL`, table rewrite or historical-baseline purge.

Useful checks in psql:

```sql
SELECT pg_size_pretty(pg_database_size(current_database()));
SELECT * FROM simulation.runs ORDER BY business_date DESC LIMIT 10;
SELECT count(*) FROM simulation.orders;
SELECT count(*) FROM simulation.users WHERE NOT is_operator;
```

Pause future execution with:

```bash
sudo systemctl disable --now shoply-simulation-generate.timer shoply-simulation-cleanup.timer
```

This stops scheduling; it does not delete records or interrupt an active service.

## Tests

```bash
npm run test:simulation --workspace backend
```

Unit tests always run. Integration tests require a **disposable PostgreSQL 18
cluster with no existing `shoply_bi` database or `shoply_simulator` role**. Never
point this at the VPS. Set `SIMULATION_TEST_ADMIN_URL` to that cluster's admin
connection string (for example `postgresql://postgres@127.0.0.1:55439/postgres` for
a local trust-auth test cluster), then run the same command. Tests create and
drop their own database and role and apply the actual application migrations.
They exercise the restricted role, totals/FKs, retries, rollback, lifecycle,
catch-up, retention, dry runs, app-reference protection and advisory locking.
