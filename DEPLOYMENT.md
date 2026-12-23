# Shoply production Docker deployment

This stack adds only frontend, backend and BullMQ email worker containers. Existing Nginx, PostgreSQL 18/pgvector and Redis remain managed independently. Run every command below in Bash on the Ubuntu VPS unless specified otherwise. Local development commands and `docker-compose.yml` are unchanged. Always specify `-f compose.prod.yaml`; do not merge the development Compose file into production.

## 1. Prerequisites and configuration

Use Docker Engine with Compose v2 and BuildKit. Place the reviewed repository checkout at `~/docker/shoply`. Do not copy a development `.env` to the VPS. The existing PostgreSQL server must already contain database `shoply` and login `shoply_user`, with access allowed from `data`. Migrations require schema/table creation privileges in that database. No database or Redis initialization is performed by this stack.

```bash
cd ~/docker/shoply
docker compose version
docker network inspect proxy data >/dev/null
cp .env.production.example .env.production
chmod 600 .env.production
openssl rand -hex 48
nano .env.production
```

Paste the generated random value into `JWT_SECRET`. Set the database password, your real HTTPS `APP_ORIGIN` (scheme and hostname, no path), SMTP credentials, verified sender and Braintree sandbox credentials. The example uses `postgres:5432`, database `shoply`, user `shoply_user`, and `redis:6379`. `env_file` supplies these values at runtime; they are excluded from both image build contexts. Nothing needs a `VITE_` variable: the browser uses relative `/api` requests.

Use Compose env-file quoting for secrets containing special characters: for example `POSTGRES_PASSWORD='value-with-$-characters'` prevents variable interpolation. Never source this file in a shell or print resolved `docker compose config` output containing secrets; use `config --quiet` to validate it.

Optional Redis ACL username/password and database index are supported. Backend and worker must use identical Redis settings and `EMAIL_QUEUE_PREFIX=shoply`. The prefix prevents either service consuming other applications' `email` jobs. Do not change it while jobs are pending. Existing Redis must use `maxmemory-policy noeviction` for BullMQ, with suitable memory headroom and persistence (normally AOF). Review that configuration in `~/docker/redis`; this project does not change it. Queue payloads include private customer data and reset/verification links, so restrict Redis access and backups. SMTP needs outbound TCP 587; payment APIs need outbound HTTPS.

Brevo uses the SMTP login and **SMTP key**, not its HTTP API key. `SMTP_PORT=587` uses STARTTLS, required by the existing mailer. `EMAIL_FROM` must be a sender verified in Brevo; configure the domain's SPF/DKIM as directed by Brevo. Missing SMTP settings prevent delivery even if the worker starts. `GEOAPIFY_API_KEY` is optional; missing it disables address lookup with a 503 response.

Braintree is deliberately **sandbox-only in the existing application**, including when `NODE_ENV=production`. Set all four sandbox variables, including a merchant account configured for **SEK**. Do not install live credentials or interpret this deployment as enabling real payments. Live charging and signed webhook/reconciliation support require a separate application change; there is no webhook route to configure in this deployment.

## 2. Build images

Use a unique release tag and retain it for rollback. Use the same `SHOPLY_IMAGE_TAG` throughout the deployment shell:

```bash
export SHOPLY_IMAGE_TAG="$(git rev-parse --short=12 HEAD)-$(date -u +%Y%m%d%H%M%S)"
docker compose --env-file .env.production -f compose.prod.yaml config --quiet
COMPOSE_PARALLEL_LIMIT=1 docker compose --env-file .env.production -f compose.prod.yaml build --pull backend frontend
```

The backend installs only its production workspace dependencies from the root lockfile, runs as `node`, and includes migrations and administration scripts. Compilation tools used for native argon2 installation stay in the dependency stage. The worker uses exactly the backend image with a different Node entry point. The frontend builds with Vite in Node 24, then serves only static output with unprivileged Nginx on 8080, including SPA fallback and immutable caching for hashed assets. No Vite server runs in production.

On the 1.6 GiB VPS, prefer building on a separate machine/CI targeting the VPS CPU architecture, then loading the images. For example, on a Linux builder with the same architecture and the same release tag:

```bash
docker compose --env-file .env.production -f compose.prod.yaml build --pull backend frontend
docker save "shoply-backend:$SHOPLY_IMAGE_TAG" "shoply-frontend:$SHOPLY_IMAGE_TAG" | gzip > shoply-images.tar.gz
scp shoply-images.tar.gz your-vps:~/docker/shoply/
# On the VPS, with SHOPLY_IMAGE_TAG set to that same tag:
gzip -dc shoply-images.tar.gz | docker load
```

The builder needs only the blank example copied as `.env.production` for Compose to read; real credentials are unnecessary for image builds. Runtime memory limits do not constrain build processes. Sequential builds reduce peaks but cannot guarantee enough free memory alongside existing infrastructure.

## 3. Migrate and start

For an upgrade, take a verified PostgreSQL backup using the existing infrastructure backup procedure before changing the schema. Stop Shoply to prevent old code, scheduled order expiration and workers writing during migrations. First deployment can run the same stop command.

```bash
docker compose --env-file .env.production -f compose.prod.yaml stop frontend backend worker
docker compose --env-file .env.production -f compose.prod.yaml run --rm --no-deps backend npm run db:migrate
docker compose --env-file .env.production -f compose.prod.yaml up -d --no-build --wait --wait-timeout 120
docker compose --env-file .env.production -f compose.prod.yaml ps
docker compose --env-file .env.production -f compose.prod.yaml logs --tail=50 backend worker
```

Migrations run transactionally under an advisory lock and record applied SQL files; rerunning is safe. They are never automatically run on API/worker startup. If migration fails, leave Shoply stopped, investigate and restore from backup if needed. A container marked unhealthy is visible in `ps`; Docker's restart policy alone does not restart unhealthy processes. The frontend check probes static serving and the backend check verifies database access. The worker has no HTTP health endpoint: require `Email worker ready` in logs and confirm delivery as described below; `--wait` only checks that it is running.

Demo seeding is intentionally disabled in production and includes fictional prices/inventory and reference photography. The exact existing seed command is `npm run db:seed`; running the following in production safely refuses to seed:

```bash
docker compose --env-file .env.production -f compose.prod.yaml run --rm --no-deps backend npm run db:seed
```

For a separate **non-production** database only, the existing development workflow remains:

```bash
# In your local development checkout, using its local .env and PostgreSQL:
npm run db:migrate
npm run db:seed
```

Do not bypass the production guard by changing `NODE_ENV`. Create the real production catalog through the admin UI with approved product data and photography. Register an account through the HTTPS site, then promote that account explicitly:

```bash
docker compose --env-file .env.production -f compose.prod.yaml exec backend npm run admin:promote --workspace backend -- owner@your-domain.example
```

## 4. Configure the existing central Nginx

`deploy/nginx/shoply.conf.example` routes `/api` and `/api/*` to `shoply-backend:3000` and everything else to `shoply-frontend:8080`. It preserves API paths/query strings, overwrites forwarded headers and resolves Docker aliases again after container recreation. Both are reached only through `proxy`; the frontend has no access to `data`. The worker joins only `data`. No application service publishes a host port, and Compose creates neither networks nor infrastructure containers.

Both Nginx access-log formats omit query strings and Referer headers to avoid recording reset/verification links. Restrict diagnostic/error logs as private operational data too. The virtual-host file is intended for inclusion inside the central Nginx `http` context (the usual `conf.d/*.conf` include).

Before enabling the virtual host, arrange DNS and a valid certificate in the existing Nginx TLS workflow. The example redirects HTTP to HTTPS and assumes certificates are already mounted at `/etc/letsencrypt/live/<domain>/`. Retain any existing ACME challenge handling if your certificate renewal requires it.

The commands below assume the existing central stack mounts `~/docker/nginx/conf.d` to `/etc/nginx/conf.d`. Verify the mount first; if it uses another host directory, use that existing directory. Select the actual running central Nginx container name from the listing (do not start another Nginx container):

```bash
docker ps --filter network=proxy --format '{{.Names}}\t{{.Image}}'
export NGINX_CONTAINER=your-existing-nginx-container-name
docker inspect "$NGINX_CONTAINER" --format '{{json .Mounts}}'
cd ~/docker/shoply
cp deploy/nginx/shoply.conf.example ~/docker/nginx/conf.d/shoply.conf
nano ~/docker/nginx/conf.d/shoply.conf
# Replace domain and certificate paths with the actual values.
docker exec "$NGINX_CONTAINER" nginx -t
docker exec "$NGINX_CONTAINER" nginx -s reload
curl --fail https://your-shoply-domain.example/api/health
curl --fail -I https://your-shoply-domain.example/products
```

Do not load the `.example` unchanged or overwrite a preexisting Shoply host file without reviewing it. The central stack and its volumes remain outside Shoply's Compose lifecycle. Docker's resolver and variable `proxy_pass` behavior are described in the [Nginx proxy module documentation](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass); network reuse follows [Docker's external network documentation](https://docs.docker.com/compose/how-tos/networking/#use-an-existing-network).

`TRUST_PROXY_HOPS=1` is set only for the API behind this single edge. Central Nginx must be the sole public ingress and must overwrite `X-Forwarded-For` with `$remote_addr`, as the example does. Treat membership of `proxy`/`data` as trusted; do not attach untrusted containers. If a CDN or another proxy is added, review real-IP handling and trust before changing the hop count. Production cookies already use `__Host-` names, `HttpOnly`, `Secure`, `SameSite=Lax`, path `/` and no Domain attribute. Keep the frontend and API on exactly `APP_ORIGIN`; existing Origin validation and signed CSRF tokens remain active. No permissive CORS configuration is needed. Changing `JWT_SECRET` invalidates existing cookies.

## 5. Verify, monitor and operate

```bash
cd ~/docker/shoply
docker compose --env-file .env.production -f compose.prod.yaml exec backend npm run redis:check --workspace backend
docker compose --env-file .env.production -f compose.prod.yaml exec backend npm run payments:check --workspace backend
docker compose --env-file .env.production -f compose.prod.yaml logs --tail=100 worker
docker stats --no-stream
```

The Braintree check generates and discards a sandbox client token; it does not charge a card. Check registration/login over HTTPS, verification mail and reset links, catalog loading, SPA route refresh, cart and sandbox checkout with the SEK merchant account. Check secure cookies in browser devtools. Queue producer success alone does not establish SMTP delivery: request verification for a controlled test account and verify receipt from Brevo, and review worker logs. Never use real card details in sandbox. Tests mock email/payments and are not provider delivery verification.

Service memory ceilings total **608 MiB** (frontend 64, backend 384, worker 160), leaving about 1 GiB for the OS and existing infrastructure, subject to their actual usage. Node heap caps are 192/96 MiB; native argon2, buffers and runtime overhead also consume memory. Backend pool size is four; worker pool maximum is one (its current mail path does not query PostgreSQL). Worker concurrency remains one. Tune only after observing peaks and load; these limits are starting values, not capacity guarantees. Logs rotate at 2 × 5 MiB per service. Containers use read-only roots, bounded temporary storage, dropped capabilities and non-root users. There are no persistent application volumes; PostgreSQL and Redis persistence remain infrastructure responsibilities.

Optional runtime settings added for Docker retain the original local defaults: `HOST=127.0.0.1`, `POSTGRES_HOST=127.0.0.1`, `TRUST_PROXY_HOPS=0`, `DB_POOL_MAX=10`, `REDIS_DB=0`, no Redis ACL credentials, and `EMAIL_QUEUE_PREFIX=bull`. Compose overrides the API bind address, proxy trust, pool and heap limits. Keep these operational overrides in Compose when updating credentials.

For future releases, repeat build, backup, stop, migration and `up` with a new tag. Keep the previous image tags and a record of the tag used for each deployment. To restart after reboot, Docker's `unless-stopped` policy applies, but independently managed PostgreSQL/Redis may become available later; the backend retries through process restart and the worker reconnects to Redis. Check health after boot.

```bash
# Stop/remove only Shoply containers; external networks and infrastructure remain.
docker compose --env-file .env.production -f compose.prod.yaml down

# Roll back images only if the schema remains compatible with that release:
export SHOPLY_IMAGE_TAG=previous-release-tag
docker compose --env-file .env.production -f compose.prod.yaml up -d --no-build --wait
```

SQL migrations have no automatic down operation. An incompatible schema rollback requires stopping Shoply and restoring the matching database backup before starting the old images. Do not prune retained rollback images or infrastructure volumes as part of deployment.

## Current seeded VPS database and release routing

The existing VPS checkout is `/var/www/Shoply`. GitHub Actions deploys the GHCR
images tagged with the merged commit, and saves `GHCR_OWNER` and
`SHOPLY_IMAGE_TAG` in its `.env`. Runtime settings remain in `.env.production`.
The seeded portfolio database is `shoply_bi` in `shoply-bi-postgres`, reached by
the API through `POSTGRES_HOST=shoply-seeded-postgres`, port 5432, with the
restricted `shoply_demo_app` role. Preserve its existing credentials and data;
do not run the local demo seeder against this database.

The central Shoply Nginx virtual host should route `/api` to
`shoply-backend:3000` and the storefront to `shoply-frontend:8080`. The separate
`shoply-demo-frontend` uses a bind-mounted build outside Git and must not be the
normal release upstream. After deployment, verify the public index and hashed
JavaScript against the running release frontend, and query `current_database()`
from the running API connection to confirm it still uses `shoply_bi`.

Before database upgrades, save a restricted `pg_dump -Fc` archive outside the
checkout and verify its archive index with `pg_restore --list`. The recovery
backup is kept in `~/.local/state/shoply/backups/`. Never commit database dumps.

## Public writable sandbox

The demo at `sandbox.shoply-swe.duckdns.org` serves the same frontend build with its own API container, PostgreSQL volume and HTTPS origin. It uses a separate session secret. Demo visitors sign in as the sample administrator or customer and share the sandbox records. The API reserves the demo identities for sign-in and limits account-security actions on those identities. Sandbox checkout can use a Braintree Sandbox merchant, and the sandbox does not send emails.

Copy [.env.sandbox.example](.env.sandbox.example) to `.env.sandbox` on the VPS and supply a separate session secret and database passwords. With that file present, the release workflow runs migrations and seeds the sample accounts and catalog before starting the sandbox API. The sample account passwords are generated inside the seed process and are never published.

Enable the [sandbox Nginx virtual host](deploy/nginx/shoply-sandbox.conf.example) with a certificate for the sandbox hostname. Add an exact HTTPS location for `/admin-demo` to the main storefront virtual host and redirect it to the sandbox's `/admin-demo` route. Keep the existing Certbot webroot available for renewal and check both hostnames after reloading Nginx.

## Admin query indexes

Migration `019_admin_query_indexes.sql` supports recent-order pagination, dashboard
period/status counts, latest payment attempts, revenue and shipping eligibility.
Product tables already have category/status, variant and image indexes; no extra
product indexes are needed for the current 64-product catalog.

For the large seeded VPS database, these six indexes were built individually with
`CREATE INDEX CONCURRENTLY IF NOT EXISTS` using the PostgreSQL owner, outside a
transaction. Each index was checked for `indisvalid` before migration 019 was
recorded under the migration advisory lock. The regular transactional migration
remains the setup path for new/local databases. An up-to-date restricted runtime
role must not be granted DDL permissions just to deploy application images.

Preserve that procedure for future large-table index upgrades: back up the schema,
review existing definitions, build concurrently with the database owner, verify all
indexes, then record the matching migration. Concurrent index creation cannot run
inside the normal transaction-based runner. See the
[PostgreSQL index documentation](https://www.postgresql.org/docs/18/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY).
Check query plans and timings again after deployment; do not prune data volumes
or database backups during image/cache cleanup.
