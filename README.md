# WebShop

React (JavaScript + Vite) frontend and a modular Express monolith backed by PostgreSQL. PostgreSQL and pgAdmin run in Docker; Node runs locally.

## Admin users

Open **Users** in the admin navigation (`/admin/users`). This page searches saved
users by name, email, phone or ID, filters by role and paginates 20 users at a time.
User details show contact information, verification/pending-email status, account
dates, active session count, saved addresses, the ten most recent orders and
whether a payment profile is linked. Password hashes, session/reset/verification
tokens and payment-provider identifiers are never returned.

Admins can edit names and international phone numbers, promote/demote other users,
revoke their current sessions and delete eligible accounts. Role changes require
confirmation and revoke all target sessions. Revocation alone allows signing in
again; it does not suspend the account. Own-role changes, own-account deletion and
self-revocation through this page are blocked. Account mutations recheck the
actor's live admin session inside a transaction and serialize role changes to
prevent competing demotions from removing all admins.

Deletion requires typing the exact current email. It permanently removes the
account and its cascading local sessions, addresses, tokens and cart. Accounts
linked to any orders, shipment administration history or a Braintree customer
record cannot be deleted. Orders and payment-provider data are preserved; this
feature does not erase remote payment data. Email/password changes continue to
use the existing customer verification and recovery flows.

All endpoints require an admin session, send `Cache-Control: no-store`, and use
CSRF protection on mutations:

- `GET /api/admin/users?q=Alex&role=customer&page=1` returns
  `{ users, pagination: { page, limit, total, totalPages } }`.
- `GET /api/admin/users/:userId` returns `{ user }` with the detail fields above.
- `PATCH /api/admin/users/:userId` accepts
  `{ "firstName": "Alex", "lastName": "Shopper", "phoneNumber": "+46701234567" }`.
- `PATCH /api/admin/users/:userId/role` accepts
  `{ "role": "admin", "expectedRole": "customer" }`; stale roles return 409.
- `POST /api/admin/users/:userId/revoke-sessions` accepts `{}` and returns 204.
- `DELETE /api/admin/users/:userId` accepts
  `{ "confirmEmail": "alex@example.com" }` and returns 204; protected accounts
  return 409. Missing users return 404; malformed/extra fields return 400.

No new environment settings or migrations are required.

## Local setup

Prerequisites: Node.js 22.19+ (Node 24 recommended) and Docker with Compose.

1. Copy `.env.example` to `.env`, set the two passwords and generate `JWT_SECRET` with the command shown in that file. A configured `.env` already exists on this machine. Never commit it.
2. Run `npm install` from the project root.
3. Run `npm run db:up` to start PostgreSQL, pgAdmin and Redis.
4. Run `npm run db:migrate` to apply SQL migrations.
5. Run `npm run db:seed` to insert the optional development catalog (32 sample products and 44 variants). It is safe to rerun and refuses production execution.
6. Run `npm run dev` to start both the API and React development server.

- Frontend: http://localhost:5173
- API health check: http://localhost:3000/api/health
- pgAdmin: http://localhost:5050 (login with `PGADMIN_DEFAULT_EMAIL` and `PGADMIN_DEFAULT_PASSWORD` from `.env`)
- PostgreSQL from the host: `127.0.0.1:5433`, database/user/password from `.env`.

In pgAdmin, register a server with hostname **postgres**, port **5432**, maintenance database matching `POSTGRES_DB`, and credentials matching `POSTGRES_USER` / `POSTGRES_PASSWORD`. Containers use the Docker service name and internal port rather than the host port.

### PostgreSQL with pgvector

The PostgreSQL service uses a pinned `pgvector/pgvector:pg18` image (PostgreSQL
18.7, pgvector 0.8.7 at migration). The restored external volume is
`webshop_postgres_pgvector_20261127`, mounted at `/var/lib/postgresql`. The
original `webshop_postgres_data` volume remains intact as a recovery snapshot.
The existing host port, database credentials, and Docker service name are unchanged.
The `vector` extension is enabled in the existing application database.

The external volume must exist before starting Compose on another machine.
For a fresh installation, run `docker volume create webshop_postgres_pgvector_20261127`
before `npm run db:up`, then apply the normal migrations and enable `vector` in
the intended database. Creating an empty volume does not restore existing data.

Local migration backups, verification checksums, the previous Compose file, and
recovery instructions are stored outside the repository at
`C:\Users\besta\AppData\Local\ShoplyBackups\pgvector-20261127-1`.
These backups include private database data and role credentials; do not commit
or share them. Follow the recovery instructions there before switching volumes.

## Local Redis and BullMQ connection setup (steps 1–2)

Start Redis alone with `docker compose up -d --wait redis` and check it with
`docker compose exec -T redis redis-cli ping` (expected: `PONG`). Node processes
on this machine will connect to `127.0.0.1:6379`; `REDIS_PORT` in the root `.env`
can override that host port. Other Compose services would use `redis:6379`.
This local development service has no password and is published only on loopback.

Redis uses the official `redis:8.10.3-alpine` image, a `redis_data` volume, AOF
persistence with an every-second fsync policy, and `maxmemory-policy noeviction`
with a 256 MB dataset limit. This keeps queue keys from being silently evicted;
writes fail when the memory limit is reached. Persistence reduces data loss but
does not guarantee zero loss on a crash. `docker compose stop redis` stops Redis
without deleting its volume. Redis logs: `docker compose logs -f redis`.

BullMQ and ioredis are installed in the backend. Set `REDIS_HOST=127.0.0.1` and
`REDIS_PORT=6379` in the root `.env` (these are also the defaults). Changing
`REDIS_PORT` also requires recreating the Redis container. `REDIS_HOST` configures
the Node client, while the Compose service publishes its host port using `REDIS_PORT`.

`backend/config/env.js` reads these values into `env.redis`.
`backend/config/redis.js` exports two connection factories:

- `createProducerConnection()` is for code adding jobs during HTTP requests.
  It disables the offline command queue, allows one retry per pending request,
  and limits command and connection waits to five seconds.
- `createWorkerConnection()` is for the background email worker. It uses
  `maxRetriesPerRequest: null`, keeps the offline command queue enabled, and omits
  a command timeout so blocking queue commands can wait. Both clients reconnect
  with increasing delays capped at two seconds.

Connections start only when a factory is called. The caller owns each connection
and must close it when done. No Redis connection is created just by importing the
module, and the Express server does not call these helpers yet. Error events log
a generic role-specific message without connection credentials or job payloads.

Run `npm run redis:check --workspace backend` to open each connection, wait for
readiness, send `PING` and close both clients. This check has a ten-second overall
deadline and exits nonzero on failure. It creates no jobs or queue data.

### Shared email queue (first email-worker block)

`backend/shared/queues/email.queue.js` defines the shared BullMQ queue named
`email`. `getEmailQueue()` creates it using `createProducerConnection()` on the
first call and reuses the same queue on subsequent calls within that Node process.
Importing the module alone opens no Redis connection. Other processes use the
same queue name, Redis instance and default BullMQ prefix to access the same jobs.

`closeEmailQueue()` closes the BullMQ queue and disconnects its supplied Redis
client. Call it during shutdown after producers have stopped adding jobs; it does
not delete queued jobs. Queue errors log a generic message without email payloads.
`emailQueue.add(name, data, options)` is a small lazy wrapper around
`getEmailQueue().add(...)`, used by auth and replaced in tests to avoid enqueueing
test emails into the development Redis queue.

### Verification email worker (second block)

Run `npm run worker:email --workspace backend` in a separate terminal. The worker
uses `createWorkerConnection()` and listens to the shared `email` queue, processing
one job at a time. It logs a readiness message after connecting to Redis.
It uses the existing root `.env` Redis and SMTP settings; no new settings are needed.

The worker supports four job types:

```js
// verification-email
{ to: 'customer@example.com', verificationUrl: '<APP_ORIGIN>/verify-email?token=<64-character hex token>' }
// password-reset-email
{ to: 'customer@example.com', resetUrl: '<APP_ORIGIN>/reset-password?token=<64-character hex token>' }
// password-changed-email
{ to: 'customer@example.com' }
// order-confirmation-email
{ to: 'customer@example.com', orderId: '<order UUID>', currency: 'SEK', totalMinor: 24900,
  items: [{ name: 'Cup', quantity: 2, unitPriceMinor: 12450 }] }
```

`backend/workers/email.processor.js` selects the handler by job name and validates
the recipient and the link's origin, route and token format,
then calls the existing Nodemailer `sendEmail()` helper. Token creation and
validation remain in auth. Unsupported job names or invalid data fail without
retrying; delivery errors are thrown so BullMQ can retry the job. Logs omit addresses,
tokens and email contents.

Ctrl+C (`SIGINT`) or `SIGTERM` stops fetching new jobs, waits for the active job,
and closes the worker and Redis connections. Shutdown has a 30-second deadline.
This follows BullMQ's [graceful shutdown](https://docs.bullmq.io/guide/workers/graceful-shutdown)
behavior. SMTP acceptance marks a job completed; it does not guarantee inbox delivery.

### Auth produces verification jobs (third block)

Registration, verification resends and pending email changes now enqueue
`verification-email` jobs from `sendVerification()`. Auth still generates the token
and stores its hash in PostgreSQL; the recipient and verification link are stored
in Redis for delivery. The previous direct-send code is commented out beside the
queue call for comparison. Password-reset emails also use this queue, as described below.

Keep Redis running and start `npm run worker:email --workspace backend` alongside
the API. If the worker is stopped, accepted jobs wait in Redis until it starts.
Successful resends return `{ "message": "Verification email queued. Check your inbox and spam folder shortly." }`.
If queueing fails, auth removes that attempt's token and returns a sanitized 503
for resends; signup and pending profile edits remain saved. A later SMTP failure
marks the job failed and does not roll back the account or delete its token.
Users can request another link after the existing one-minute cooldown.
The API closes its producer queue during
shutdown after HTTP requests finish.

### Email retries and cleanup (fourth block)

New email jobs use three total delivery attempts, with exponential backoff starting
at 5000 ms: a five-second wait before the second attempt and ten seconds before the
third. Invalid job names or payloads still fail once with `UnrecoverableError`.
Successful jobs are removed immediately. Failed jobs use `removeOnFail` with
`age: 86400` (seconds) and `count: 100`. Age cleanup is lazy, evaluated when another
job fails; it is not an exact expiration timer. See BullMQ's
[retry behavior](https://docs.bullmq.io/guide/retrying-failing-jobs) and
[job cleanup](https://docs.bullmq.io/guide/queues/auto-removal-of-jobs).

Restart the API to use these defaults for newly queued jobs. Existing jobs keep
the options saved when they were added. No environment settings have changed.
Run `node --import ./backend/tests/setup.js --test ./backend/tests/email.queue.test.js`
with `TEST_EMAIL_REDIS=1` to exercise real retries and cleanup against Redis using
an isolated queue prefix and mocked SMTP. This takes about 20 seconds because it
uses the actual five- and ten-second retry delays.

### Order confirmation and password security alerts

New orders queue `order-confirmation-email` after the order, purchased-item
snapshots, inventory reservation and cart changes commit. Checkout replays return
the existing order without queueing another confirmation. The message includes
the order ID, saved item names/quantities/prices, SEK total and a link to `/orders`.
It says the order was awaiting payment at placement; it is not a payment receipt.

Successful authenticated password changes and password resets queue
`password-changed-email` after their transactions commit. It contains a security
notice and the app's password-recovery link, never a password or reset token.
Invalid, expired, reused or rolled-back changes do not generate alerts. The reset
repository returns the affected email address instead of `true` on success so
the recipient comes from the account locked during the transaction.

These informational notifications use `shared/notifications.js`: queueing errors
log a generic message and leave the completed action successful. This is best-effort
enqueueing: an API crash between commit and enqueue, or Redis being unavailable,
can lose an alert; no database outbox or replay mechanism is introduced here.
Once enqueued, all four email types use the same worker, retry and cleanup policy.
No schema changes, migrations or new environment variables are required. Restart
the API and email worker after updating. Email-change and order-cancellation
notifications are outside this change.

## SMTP email setup

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM` in the
root `.env` using the placeholders in `.env.example`. For Brevo, use the SMTP
Login and SMTP key, plus a verified sender address for `EMAIL_FROM`. Restart the
backend after changing settings. Keep credentials out of frontend code and Git.

`backend/shared/email.js` exports `sendEmail({ to, subject, text, html })` for
backend services. It creates a reusable Nodemailer transporter on first use,
requires encrypted SMTP (STARTTLS on port 587, immediate TLS on port 465), and
returns sanitized 503 errors for missing configuration or delivery failures.
SMTP acceptance does not guarantee inbox delivery. No email is sent at startup.
The email worker uses this helper to send plain-text verification and password-reset emails.

### Password recovery

The login page links to `/forgot-password`. Its form sends
`POST /api/auth/forgot-password` with `{ "email": "user@example.com" }`.
The reset link should target `/reset-password?token=<raw-token>`.
That page validates matching new passwords (15–128 characters) and sends
`POST /api/auth/reset-password` with `{ "token": "<raw-token>", "password": "<new-password>" }`.
Confirmation stays in the browser and is not included in the request.
Both requests use the existing API client, credentialed cookies and CSRF header;
the frontend does not store passwords or reset tokens in browser storage.

The frontend accepts a successful JSON response or 204 from these endpoints.
It shows a generic email confirmation only after success, handles failures and rate
limits, and offers a new link for invalid/expired tokens (400 or 410). Successful
password reset clears the local auth/account cache and links to login. Both forms
are connected to the API. Live delivery still depends on working SMTP credentials
and the provider's sender configuration.

`POST /api/auth/forgot-password` accepts exactly `{ "email": "user@example.com" }`.
It requires the allowed Origin, JSON content type and CSRF header/cookie, but no
login session. It trims/lowercases the email and returns 400 for invalid input,
403 for failed CSRF/origin checks and 429 after five requests per IP per 15 minutes.
Otherwise, known and unknown accounts receive 200 with the same response:

```json
{ "message": "If an account exists for this email, we will send a password reset link." }
```

For an existing account, the service generates 32 random bytes, queues the hex token
in a link under the configured `APP_ORIGIN`, and stores only its SHA-256 hash in
`password_reset_tokens` with a 30-minute expiry. A database-enforced 60-second
cooldown suppresses duplicate sends across IPs; later requests replace the previous
token. Requesting a reset does not change the password or revoke sessions.
Queueing failures log a generic message, remove the failed token by its hash, and retain
the same HTTP confirmation to avoid exposing account existence through errors.
The `password-reset-email` job contains `{ to, resetUrl }` and is processed by the
same email worker with the shared three-attempt retry and cleanup defaults. The
previous direct-send code remains commented out in `auth.service.js`. Tokens are
created and validated by auth, not by the worker. Once queued, SMTP failures are
retried by the worker and do not delete the token; it expires after 30 minutes.
The generic response does not claim successful delivery. Database and queue timing
can still differ between known and unknown accounts. Acceptance is not a guarantee
of delivery to the inbox. Run the worker alongside the API, and restart both after
this change. Tests use isolated PostgreSQL schemas and mocked SMTP; they never
send real emails. No new environment settings are required.

`POST /api/auth/reset-password` accepts exactly:

```json
{ "token": "<64-character-lowercase-hex-token>", "password": "<15-to-128-character-password>" }
```

It requires allowed Origin, JSON content type and CSRF header/cookie, but no login.
Validation failures and invalid, expired, replaced or consumed tokens return 400;
CSRF failures return 403. The endpoint has a separate limit of ten attempts per IP
per 15 minutes (429), so requesting an email does not consume reset-submit attempts.
The service hashes the new password using Argon2id and hashes the token using
SHA-256. One transaction locks the account, rechecks and consumes the unexpired
token, updates the password and revokes all sessions. Any failure rolls back all
three changes. Concurrent submissions of one token can succeed only once.
Success clears this browser's session cookie and returns 200:

```json
{ "message": "Your password has been reset. Sign in with your new password." }
```

Resetting does not automatically sign the user in. Login rechecks the verified
password hash while holding the same account lock, preventing stale password
verification from creating a session after a reset. Confirming a new profile email
invalidates pending reset links; requesting an email change or changing only the phone does not. No new configuration,
dependencies or migrations are required for reset submission.

### Account security and password changes

`/account/security` is a protected account tab with a password card and an
expandable change-password form. It collects the current password, new password
and confirmation. Cancel discards the values; fields and submission/cancel
controls are disabled while saving. Passwords start masked, with a show option.
The confirmation stays in the browser. One request sends both passwords:

```http
POST /api/auth/change-password
Content-Type: application/json
X-CSRF-Token: <csrf-token>

{ "currentPassword": "<current-password>", "newPassword": "<new-password>" }
```

The endpoint requires the session cookie and allowed Origin. It accepts only
those two fields. The new password must contain 15–128 characters and differ
from the current password. The account ID always comes from the session.
Incorrect current passwords return 400 with a `currentPassword` field error;
they do not sign the user out. Invalid input returns 400, expired/missing sessions
return 401, failed Origin/CSRF checks return 403, and more than five attempts per
IP per 15 minutes return 429. Passwords are not logged or saved in browser storage.

After verifying the current Argon2id hash, the service generates the new hash and
a fresh session. One transaction locks the account, rechecks the verified hash and
initiating session, updates the password, deletes pending reset links, revokes old
sessions and inserts the replacement session. Failure rolls back every change.
This prevents a stale or concurrently revoked session from changing the password.
Success sets a new HTTP-only session cookie and returns 200 with `{ "user": { ... },
"message": "Password changed. Other devices have been signed out." }`. This browser
stays signed in and the UI confirms the change; other devices must sign in again.
No migrations, configuration changes or additional dependencies are needed.

## Email verification

Run `npm run db:migrate` to apply `009_email_verification.sql`. Existing accounts
start unverified; signup queues a verification email without undoing account creation
if queueing fails. Run the email worker to send queued messages. Login and browsing remain available while unverified. Checkout is
not implemented yet; its future backend must require a verified email.

Public user responses include `emailVerified` (boolean) and `pendingEmail` (nullable).
The profile badge reflects the server state. Email edits through `PATCH /api/auth/me`
keep the login email and its verification status until the new address is confirmed.
The pending address can be replaced or cancelled. Phone verification remains deferred.

| Endpoint | JSON body | Authentication |
| --- | --- | --- |
| `POST /api/auth/resend-verification` | `{}` | Session required |
| `POST /api/auth/verify-email` | `{ "token": "<64-character-hex-token>" }` | No session required |
| `POST /api/auth/cancel-email-change` | `{}` | Session required |

All three endpoints require allowed Origin, JSON content type and a CSRF header/cookie.
Tokens contain 32 random bytes; PostgreSQL stores only their SHA-256 hashes, bound
to a user and target email, with a 24-hour expiry. Redis holds the full link in
the email job so the worker can send it. Resending replaces the previous token. A
per-account 60-second cooldown survives pending-target changes. Resends and email
edits share a five-per-IP-per-hour limit; confirmation permits 20 attempts per IP per
15 minutes. Rate limits return 429, malformed/expired/used tokens return 400,
unauthenticated protected requests return 401, CSRF failures return 403, an email
claimed before confirmation returns 409, and explicit resend queueing errors return 503.

Links open `/verify-email?token=...`. Opening the page never consumes the token;
the user explicitly selects Verify email to POST it. One transaction locks the user,
rechecks token target and expiry, updates verification status and consumes the token.
For an email change it also clears pendingEmail, invalidates password-reset links and
revokes all sessions. Sign in again using the new address. Verifying the current
address preserves sessions and never signs in a visitor automatically. Confirmation
returns only a message, never another account's user data or credentials.

Tests run with `npm test --workspace backend`; its preload supplies dummy SMTP
settings, a local transport and a stub queue producer so tests cannot send real
email or enqueue jobs in the development queue. The optional real-Redis test uses
an isolated BullMQ prefix and mocked SMTP. Run it in PowerShell with:

```powershell
$env:TEST_EMAIL_REDIS = '1'
try {
  node --import ./backend/tests/setup.js --test ./backend/tests/email-verification.test.js
} finally {
  Remove-Item Env:TEST_EMAIL_REDIS
}
```

Redis and PostgreSQL must be running. Provider interaction tests override the
transport to exercise failures. No new
dependencies or environment settings are required. Live Brevo delivery and inbox
placement must be checked separately.

## Structure

```text
backend/
  app.js                 Express app and module routing
  server.js              Database check, HTTP startup and shutdown
  config/env.js          Root .env loading
  db/db.js               Shared PostgreSQL pool and query helper
  modules/health/        Database health endpoint
  modules/auth/          Authentication routes, validation, services and SQL repository
  modules/products/      Public catalog routes, validation, services and SQL repository
  migrations/            Versioned SQL schema migrations
  seeds/                 Fictional development product data and photo source manifest
  scripts/seed-products.js Explicit, transactional catalog seed command
frontend/
  src/App.jsx            Router and query provider
  src/features/auth/     Forms, authentication hooks and API calls
  src/pages/             Public home, login, signup and protected account pages
  src/features/products/ Catalog API calls, queries and browsing/detail components
  public/images/products/ Locally served, optimized demo photographs and SOURCES.md
compose.yaml             PostgreSQL and pgAdmin with persistent volumes
```

Keep future business features inside `backend/modules/<feature>/` with their own routes, services and database queries. All modules run in the same Express process and share the database pool. Use parameterized queries, e.g. `query('SELECT * FROM products WHERE id = $1', [id])`.

Vite proxies `/api` requests to the Express port configured in `.env`. Database credentials stay on the backend; frontend variables prefixed `VITE_` are public.

## Braintree sandbox setup (steps 1–4)

The backend installs the official `braintree` Node SDK. Add `BRAINTREE_MERCHANT_ID`,
`BRAINTREE_PUBLIC_KEY` and `BRAINTREE_PRIVATE_KEY` to the root `.env` using your
sandbox account credentials. Keep the private key local and replace any key shared
in chat. The tracked `.env.example` contains empty placeholders only. Never expose
these settings through `VITE_` variables or frontend code.

`backend/config/env.js` reads these settings into `env.braintree`.
`backend/modules/payments/braintree.client.js` exports `getBraintreeGateway()`.
The function validates that all three values are present and creates one reusable
SDK gateway explicitly configured for `braintree.Environment.Sandbox`. It creates
the object on first use so existing store features can run without payment setup.
Construction does not validate credentials with Braintree or make network requests.
Restart the backend after changing `.env`.

After configuring the credentials, run `npm run payments:check --workspace backend`
from the project root. This explicit check requests a client token from the sandbox,
using Node's system certificate store with TLS verification enabled. This command
requires Node 22.19+ or a current Node 24 release (recommended for this project). It
checks that it is nonempty and prints `Braintree sandbox connection successful.`
The token is discarded without printing or saving it. Configuration, authentication
or network failures print a safe message and exit with a nonzero code. The command
does not create customers, save cards, charge payments or access PostgreSQL (the
shared configuration still requires the existing database and JWT environment settings).
Nothing contacts Braintree automatically during application startup.

### Client-token endpoint

`POST /api/payments/client-token` accepts an empty JSON object (`{}`), with no query
parameters. It requires the signed-in session cookie, allowed `Origin`, and
`X-CSRF-Token` header (obtain the token from `GET /api/auth/csrf`). It returns 200
with `{ "clientToken": "..." }` and `Cache-Control: no-store`. The route delegates
to a controller for input/response handling and a service for the Braintree SDK call.
No customer ID or other gateway options are accepted from the browser.

Unauthenticated requests return 401; invalid Origin/content type/CSRF returns 403;
unsupported input returns 400. Valid authenticated and CSRF-verified requests are
limited to 20 per minute per IP, with excess requests returning 429. Missing payment
configuration, provider failures and malformed provider results return a safe 503
without revealing SDK errors. The gateway has a ten-second network socket timeout.
Backend dev/start scripts use Node's system certificate store with TLS verification
enabled, matching the connection-check command.

The frontend uses this endpoint to initialize sandbox Hosted Fields. This endpoint creates only a client
token; it does not save or charge a card.

### Braintree customer-link table

Migration `007_braintree_customers.sql` adds `braintree_customers`. Run
`npm run db:migrate` to apply it. `user_id` is both the primary key and a foreign
key to `users`, allowing one customer link per Shoply user. The unique, required
`braintree_customer_id` prevents sharing one Braintree customer between Shoply
accounts. IDs must be nonempty, have no surrounding spaces and fit 255 characters.
`created_at` and `updated_at` default to the insertion time; future update queries
must explicitly maintain `updated_at`.

The table contains no card details or payment method tokens. The repository in
`backend/modules/payments/payment.repository.js` exports
`findBraintreeCustomerByUserId(userId)` (row or `null`) and
`createBraintreeCustomerLink(userId, braintreeCustomerId)` (inserted row). Both
use parameterized SQL and return database column names, including timestamps.
Each accepts an optional final database/client argument, defaulting to the shared
pool, so the service can control a transaction. The repository never starts
or commits transactions and never contacts Braintree. Inserts preserve existing
links by allowing uniqueness/foreign-key violations to propagate to the caller,
rather than silently replacing ownership. `lockUserForCustomerLink(userId, client)`
locks the owning user row inside the service's transaction. Deleting a Shoply user
cascades to their local link only; SQL does not delete anything from Braintree.
This integration currently uses one sandbox account. Sandbox customer IDs cannot
be reused when switching to a live or different merchant account; environment/account
separation must be handled before enabling that switch.

`getOrCreateBraintreeCustomer(userId)` in `payment.service.js` accepts a trusted
session user ID and returns a Braintree customer ID. It begins a transaction,
locks the user row, and reuses an existing link without calling Braintree. Missing
users receive 401. For an unlinked user it uses a stable customer ID consisting of
`sl_` plus the user's UUID without hyphens (35 characters, within Braintree's
36-character limit). It finds that customer first and creates it only on Braintree's
explicit Not Found response, then inserts the local link and commits. No names,
emails, phone numbers or card data are sent during customer creation.

The user row lock serializes concurrent requests. Stable IDs let a later retry
recover if Braintree created the customer but its response was lost or the database
write failed. A SQL rollback cannot undo a Braintree creation; the next call finds
and links that same remote customer. SDK failures, malformed responses and database
errors return a safe 503 without provider details. The incremental `/methods` route
calls this service, but the frontend does not call it yet. It does not save cards
or create payments. Existing links
are reused as stored; reconciliation after manual Vault deletion is deferred.
Customer API reference: [Braintree customer creation](https://developer.paypal.com/braintree/docs/reference/request/customer/create/node).

### Save a card in the Braintree Vault

`POST /api/payments/methods` identifies the session user, creates/reuses their linked
Braintree customer, and saves the supplied card nonce in that customer's Vault. Send
`{ "nonce": "the-single-use-nonce" }` as JSON, with the session cookie, allowed
`Origin` and `X-CSRF-Token`. Unknown fields (including user/customer IDs), query
parameters, missing/non-string nonces, whitespace/control characters and strings
over 1024 characters return 400. The nonce is opaque; validation only checks the
request shape, not whether Braintree issued it.

The controller calls `savePaymentMethod(userId, nonce)` in the payment service. The
service gets the customer ID and calls `gateway.paymentMethod.create` with only
`customerId`, `paymentMethodNonce` and `options: { verifyCard: true }`. The backend
always requests verification, independently of browser input. On success it checks
the returned card belongs to the expected customer and returns an allowlist of
fields; it never returns the raw SDK object, billing information or nonce.

Success is **201** with this response shape:

```json
{
  "paymentMethod": {
    "token": "saved-card-token",
    "brand": "Visa",
    "last4": "1111",
    "expirationMonth": "12",
    "expirationYear": "2030"
  }
}
```

Braintree stores the card and its payment method token. PostgreSQL still stores
only the user/customer link; no new migration or card table is needed. The frontend
sends its nonce to this endpoint and displays the returned masked card. Saved-card removal is described below; purchase/payment flows remain deferred.

Authentication/CSRF failures return 401/403. Provider validation or verification
rejections return **422** with safe instructions to enter the card details again.
Missing configuration, SDK exceptions, malformed results and unexpected card
ownership return **503** without provider details. A timeout may happen after
Braintree has saved the card, so the service does not retry or reuse the nonce
automatically. A rejected save can leave an empty customer/link for reuse.
Requests are independently limited to 20 per minute per IP, with excess requests
returning 429. Responses use `Cache-Control: no-store`.

This sandbox integration does not create a purchase transaction. Card verification
can use a zero-value or small temporary authorization (not a settled purchase);
see [Braintree card verification](https://developer.paypal.com/braintree/docs/reference/request/payment-method/create/node).

### Read saved cards

`GET /api/payments/methods` requires a current authenticated session and accepts no
query parameters or request body. It calls `listPaymentMethods(userId)`, looks up
the session user's local customer link, and returns `{ "items": [] }` immediately
if no link exists. It never creates a customer or card. For an existing link it
calls Braintree `customer.find` and maps only that customer's `creditCards` to the
same token/brand/last4/expirationMonth/expirationYear summary used by POST. The
customer ID and each card's ownership are checked before returning data.

Success is 200 with `{ "items": [ ...maskedCardSummaries ] }` and
`Cache-Control: no-store`. No CSRF token is needed for this read-only endpoint.
Unauthenticated requests return 401; unsupported input returns 400; the independent
60-per-minute per-IP read limit returns 429. Missing/malformed remote customers,
unexpected card ownership, configuration problems and provider failures return a
safe 503 rather than silently reporting an empty Vault. Reads leave local links
unchanged. [Braintree customer response reference](https://developer.paypal.com/braintree/docs/reference/response/customer/node).
SDK setup reference: [Braintree Node.js server setup](https://developer.paypal.com/braintree/docs/start/hello-server/node).

## Commands

- `npm run dev:backend` / `npm run dev:frontend`: run either app independently.
- `npm run payments:check --workspace backend`: explicitly verify Braintree sandbox credentials by generating and discarding a client token.
- `npm run build`: build the frontend to `frontend/dist`.
- `npm run lint`: lint the frontend.
- `npm test`: backend integration tests and frontend interaction tests. Backend tests create and remove a separate randomly named PostgreSQL schema; Docker PostgreSQL must be running.
- `npm run db:migrate`: apply pending migrations transactionally; safe to run again.
- `npm run db:seed`: insert the development catalog without overwriting existing products, prices or inventory. This is never run automatically during startup or migration.
- `npm start --workspace backend`: run the API without watch mode.
- `npm run db:down`: stop the database containers while retaining data.
- `npm run db:logs`: stream container logs.

Database and pgAdmin credentials initialize their volumes on first startup. Changing the passwords in `.env` does not update credentials already stored in existing volumes.

## Delivery location (frontend milestone)

The header includes a responsive delivery-location chooser. Guests can explicitly
request device location or sign in; the popup never requests location on page load.
The frontend expects `POST /api/locations/reverse-geocode` to return `{ "city": "..." }`.
The backend validates coordinates and calls Geoapify for a city-level result with
an eight-second timeout. Configure `GEOAPIFY_API_KEY` in the root `.env` to enable
lookup. Missing configuration or provider failures return **503**; no usable city
returns **422**. Only a successfully resolved city is kept in session storage.
Signed-in customers see a link to Account → Addresses and an explanation that saved
addresses are coming next. No address tables have been added. Backend configuration
reads the optional `GEOAPIFY_API_KEY` from the root `.env`; keep this key server-side.
See [the frontend walkthrough and planned API contract](docs/delivery-location.md).

## Saved addresses

Signed-in customers can open the shared Add address form from the header chooser
or Account → Addresses. The frontend expects `GET /api/addresses`,
`POST /api/addresses`, `PATCH /api/addresses/selected`, and
`PATCH /api/addresses/default`. POST now saves to
PostgreSQL and returns 201 with the updated address book. Failed saves retain
the form values. Address data is not stored in browser storage.
Migration `006_addresses.sql` now creates `addresses` and
`user_address_preferences`; run `npm run db:migrate` to apply it. The schema stores
default and delivery-selection references with database-enforced ownership.
The POST route enforces authentication and CSRF protection; its controller validates
and normalizes input, then calls the transactional service. The repository and service
are implemented and tested, including a 20-address per-customer limit. Invalid
input returns 400 with field-specific errors.
GET now loads the signed-in customer's address book after refresh without changing
preferences or requiring a CSRF token. Reads use a consistent, read-only database
snapshot and are limited to 60 per minute per IP. PATCH selects an owned address
under the customer row lock, preserves the default, and returns the updated book
with 200. POST and PATCH share a 20-per-minute per-IP write limit. Missing or
another customer's address returns 404 without changing preferences. Successful
write responses update the current UI. The account cards' Set as default action
PATCHes `/api/addresses/default` with `{ "addressId": "<uuid>" }`, preserves explicit
delivery selection, and returns 200 with the updated book. It uses the same
ownership, CSRF, transaction, and write-limit rules as selection.
Edit reuses the prefilled form and calls `PATCH /api/addresses/:addressId` with
the complete editable details; the ID/default/selected references are preserved.
Remove requires confirmation and calls `DELETE /api/addresses/:addressId`.
Deleting the default chooses the oldest remaining address, deleting the selected
address clears explicit selection, and removing the last address leaves an empty
book. Both return 200 with the updated book and enforce ownership under the
customer lock. Location-based form autofill calls the authenticated
`POST /api/locations/reverse-address` endpoint and suggests available Swedish street,
city and postcode fields. It asks before replacing existing values and never saves
automatically. The service shares Geoapify request logic with the header's city lookup.
See [the autofill contract and local certificate-trust note](docs/address-autofill.md).
See [the API contract and walkthrough](docs/saved-addresses.md).

## Shopping cart

Signed-in customers can add the selected in-stock variant from product details, choose 1–99 units, view the cart count in the header, and automatically update quantities or remove items at `/cart`. Quantity edits are debounced (450ms); totals update optimistically and roll back on failure. Removed items can be restored using Undo, subject to current stock availability. Guests are sent to login with a return URL. Run `npm run db:migrate` to apply `005_cart.sql`; no new environment variables are required.

The cart is stored in PostgreSQL (`carts`, `cart_items`) and belongs to the authenticated user. Each variant appears once. Writes use a transaction and a cart row lock to serialize simultaneous requests. Prices and stock come from the catalog; quantities are validated on the server. Adding does not reserve or decrement stock. Cart reads return current prices and mark unavailable quantities. Removed catalog variants are removed from carts by a foreign-key cascade. Checkout and payment remain unavailable.

All endpoints require the session cookie; writes also require the existing CSRF token and allowed Origin. Responses use `Cache-Control: no-store`.

| Endpoint | JSON body | Result |
|---|---|---|
| `GET /api/cart` | — | Current cart |
| `POST /api/cart/items` | `{ "variantId": "<uuid>", "quantity": 2 }` | Add/increment a variant |
| `PATCH /api/cart/items/:itemId` | `{ "quantity": 3 }` | Set quantity |
| `DELETE /api/cart/items/:itemId` | `{}` | Remove an item |

Successful responses return `{ items, itemCount, subtotalMinor, currency: "SEK" }`. Items include `id`, `variantId`, `productId`, `name`, `sku`, `options`, `quantity`, `priceMinor`, `lineTotalMinor`, `currency`, `available`, and `image` (variant photo, shared product photo, or null). Money is in integer öre. Invalid input returns 400, unauthenticated requests 401, failed CSRF checks 403, another customer's or missing item 404, and unavailable variants/insufficient stock 409. Limits: 99 units per item and 100 distinct items per cart.

## Authentication

The home page `/`, catalog `/products` and details `/products/:id` are public. `/login` and `/signup` open from the account link. `/account` requires authentication and returns visitors to their intended internal page after login.

Registration requires `firstName`, `lastName`, `phoneNumber`, `email`, and `password`. Names support Unicode. Valid Swedish mobile and landline numbers are stored in E.164 format (`+46…`); email is trimmed and lowercased with database-enforced uniqueness. Phone numbers are not unique account identifiers. Passwords must contain 15–128 characters and are stored as salted Argon2id hashes. Email ownership verification and password recovery are implemented. SMS ownership verification remains deferred.

The `users.role` column accepts only `customer` or `admin`. Public registration always creates a customer and rejects extra fields such as `role`. To promote an existing account locally:

```sh
npm run admin:promote --workspace backend -- person@example.com
```

This command requires database access. There is no public role-management endpoint. Backend modules can import `requireAuth` and `requireRole` from the auth module's `index.js` to protect future admin API routes. Authorization reads the current database role on each authenticated request; it does not trust a role sent by the browser or cached in the JWT.

### Admin route foundation

After signing in with an admin account, use the **Admin** button in the shopping header to open `/admin`. This button is hidden for visitors and customers. The route has its own `AdminLayout` and left sidebar, with **Dashboard**, **Products** (`/admin/products`) and **Back to shop** navigation. The desktop sidebar starts as a 72px icon rail and expands on hover or visible keyboard focus. It overlays the page while expanded so the workspace does not shift. Navigation links retain accessible names and active-page indicators. On narrow screens the Menu button opens a sliding modal drawer with full text labels. The shared `Drawer` component uses the browser's native dialog for focus trapping, Escape handling and focus restoration, with a close button, backdrop dismissal and reduced-motion support. Customer routes continue to use `MainLayout` and the shopping header. Both branches are defined in `frontend/src/app/router.jsx`; unknown admin URLs show the shared not-found page inside the admin layout.

`RequireAdmin` reuses `RequireAuth` for session loading, errors and login redirects, then checks the role returned by `/api/auth/me`. Visitors are sent to `/login?next=%2Fadmin` and returned after login. Signed-in customers see an access-denied page with a link to their account. Refresh the page after using the local promotion command so the frontend fetches the updated role.

The Products page lists real catalog data, including draft and archived products, status, the lowest active variant price, active variant count and availability. `GET /api/admin/products` supports the public list parameters plus admin-only status and availability filters, searches variant SKUs as well as names/descriptions, and keeps the same bounded pagination shape, with a separate admin response containing `status` and `activeVariantCount`. Products without active variants show a price of `null` and a count of zero. The endpoint requires a valid session and the current database admin role and returns `Cache-Control: no-store`. Guests receive 401 and customers receive 403. The public API continues to exclude unpublished products and internal admin fields.

Product creation and editing are available at `/admin/products/new` and `/admin/products/:id/edit`. The editor manages shared fields, specifications, ordered dynamic options/values, actual variants, prices, stock, activation and shared/variant image associations. Uploads and dashboard metrics remain future work. Administrative reads and writes enforce server-side authentication and the current database role; writes also enforce origin and CSRF checks. Tests cover role authorization and revocation, draft visibility, sidebar navigation, drawer dismissal, product loading/retry and layout separation.

Each login creates an independent PostgreSQL session and an 8-hour JWT cookie containing only identifiers and token metadata. JWTs are signature-, algorithm-, issuer-, audience- and expiry-checked, and the database session must still exist and be unexpired. Signing out revokes this device; signing out everywhere revokes all sessions for the account. Sessions survive backend restarts. Future password-change/reset flows must call `revokeUserSessions` from the auth module. Expired rows may be periodically removed with `DELETE FROM sessions WHERE expires_at <= now()`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/auth/csrf` | Set an HttpOnly CSRF cookie and return its signed token |
| POST | `/api/auth/register` | Create a customer and sign in; returns 201 and public user data |
| POST | `/api/auth/login` | Email/password login; returns public user data |
| GET | `/api/auth/me` | Current user; returns 401 without a valid session |
| POST | `/api/auth/logout` | Revoke the current session; returns 204 |
| POST | `/api/auth/logout-all` | Revoke all current user's sessions; returns 204 |

Registration JSON example:

```json
{
  "firstName": "Åsa",
  "lastName": "Öberg",
  "phoneNumber": "0701234567",
  "email": "asa@example.com",
  "password": "choose a unique long passphrase"
}
```

Login accepts only `email` and `password`. Successful registration/login returns a `user` object with `id`, `firstName`, `lastName`, `phoneNumber`, `email`, and `role`. Errors use `{ "message": "…", "fields": { "fieldName": "…" } }`, with `fields` present for validation failures. JWTs and password hashes are never returned in JSON.

All POST and PUT requests require JSON, the exact configured `Origin`, the CSRF cookie, and the token from `/api/auth/csrf` in `X-CSRF-Token`. The frontend API client handles cookies and CSRF automatically. Open the app at **http://localhost:5173**, matching `APP_ORIGIN`; using `127.0.0.1` instead will fail origin checks unless you change that setting. Production should serve the frontend and `/api` under the same HTTPS origin, set `NODE_ENV=production` and `APP_ORIGIN=https://your-domain`, and keep secrets server-side. Production cookies use `Secure`, `HttpOnly`, `SameSite=Lax`, and the `__Host-` prefix. No tokens are stored in localStorage.

Security measures include Helmet headers on API responses, a 16 KB JSON request limit (512 KB for authorized admin catalog writes), strict server-side field validation, parameterized SQL, generic login failures, and CSRF protection. Per-IP rate limits now cover login (20 requests / 15 minutes), registration (10 / hour), CSRF-token requests (120 / minute) and the combined products/categories API (180 / minute). Excess requests return JSON with status 429 and a `Retry-After` header. Limits use in-process storage for this single Express instance, reset on restart, and need shared storage or equivalent edge protection before scaling to multiple instances. Proxy trust is disabled; configure it precisely for the actual deployment rather than trusting arbitrary forwarded headers. Do not treat this local setup as a completed production deployment.

## Product catalog

The backend product module separates storefront routes/controllers from
`admin-product.routes.js`, `admin-product.controller.js`, and
`admin-product.service.js`, following the admin orders structure. Shared product
reads, SQL and response mapping remain reusable within the module; graph writes
stay in `product.write.repository.js`. Admin authentication, role checks, CSRF,
request limits, transactions and API response contracts are unchanged.

The catalog supports database-backed browsing and admin creation/editing. Customer option selectors are rendered from API definitions, with variant-specific prices, availability and images. Missing combinations are shown as unavailable while other selections are preserved. Uploads, carts and checkout remain future increments; there is no public catalog mutation endpoint or simulated purchase button.

The shared header contains product search with a category dropdown on its left, populated from the categories API. Select a category and submit to browse it, or enter a search term to search within it. Search works from any route and navigates to `/products`; submitting from the catalog preserves sorting and resets pagination. Committed search/category values follow the URL, including Back/Forward navigation. On narrow screens the search occupies a second full-width header row. Sorting remains above the product grid.

The customer catalog uses TanStack Query infinite queries to append 12 products at a time as the end of the list approaches. Search, category and sorting remain in the URL and select a separate result list starting at page 1; legacy `page` URL values are ignored. A keyboard-accessible Load more button also works without IntersectionObserver. Next-page failures keep existing cards visible and require an explicit retry. Availability and price filters apply to all loaded products. The REST API and admin catalog retain pagination.

Generic `Button`, `Input` and `Select` controls live in `frontend/src/components/ui/`. `Header.jsx` handles layout and imports `CatalogSearch` through the products feature's public API; category fetching, form drafts and product search navigation stay inside that feature. Header styles live in `components/layout/header.css`, shared form-control styles in `components/ui/controls.css`, and catalog styles in `styles/catalog.css`.

The seed catalog is explicitly marked as a demo in the UI. The original generic listings are fictional; 40 additional shoes use real Nike, Jordan and PUMA model names and matching manufacturer photographs. Prices, size options and inventory remain development examples, not supplier offers. Product data lives in `backend/seeds/products.js` and `backend/seeds/shoes.js`; the frontend reads only the API. Run `npm run db:seed` to add the shoes to an existing development database. Records use deterministic seed IDs and unique slugs. Existing products and all their children are skipped on reruns, including renamed seed products. Seeds do not act as a catalog update command, and removing a seed entry does not delete a database record.

### Database ownership

- `categories` identifies browsing categories.
- `products` owns names, slugs, plain-text descriptions, category, draft/active/archived status and a shared `specifications` JSON object.
- `product_options` defines ordered product-specific attributes; `product_option_values` defines their ordered allowed values. Names/values are unique within their parent ignoring case and surrounding whitespace.
- `product_variants` owns SKU, integer price in öre, SEK currency and active status. `variant_option_values` selects exactly one value per option. Same-product foreign keys and a database-derived combination identity protect these selections. Simple products use one default variant with no selections. Legacy zero-variant products remain visible only to admins.
- `inventory` owns nonnegative stock for each variant. It is not cached as authoritative client state.
- `product_images` stores storage keys, alt text, dimensions, order and an optional variant association constrained to the same product.

Foreign keys, unique SKU/option constraints and nonnegative price/stock checks protect data integrity. Public reads exclude draft/archived products and inactive variants. Only a stock availability boolean is exposed. Later checkout must revalidate price and inventory transactionally; browsing availability is not a stock reservation.

### Read API contract

| Method | Endpoint | Response |
|---|---|---|
| GET | `/api/products` | `{ items, pagination: { page, limit, total, totalPages } }` |
| GET | `/api/products/:id` | `{ product: { id, slug, name, description, specifications, category, options, images, variants } }` |
| GET | `/api/categories` | `{ items: [{ id, name, slug }] }` for categories with published products |

Listing query parameters:

- `q`: literal name/description search, maximum 100 characters.
- `category`: category slug, such as `shoes`.
- `sort`: `newest` (default), `price-asc`, `price-desc` or `name`. Price sorting uses the lowest active variant price.
- `page`: integer 1–9999, default 1.
- `limit`: integer 1–48, default 12.

Example: `GET /api/products?category=shoes&q=sneaker&sort=price-asc&page=1&limit=12`.

Each list item contains `id`, `slug`, `name`, `category`, `priceMinor`, `hasPriceRange`, `currency`, `inStock` and `image` (or `null`). Prices use integer minor units, e.g. `44900` represents SEK 449.00. Images contain `url`, `alt`, `width` and `height`. Details include ordered `options` with `id`, `name`, `position` and ordered `values` (`id`, `value`, `position`). Variants contain `id`, `sku`, `optionValueIds`, `priceMinor`, `currency`, `active` and `inStock`; detail images may include `variantId`. Internal inventory quantities are omitted. Product IDs are UUIDs, and the public detail route uses the ID rather than the slug.

Invalid, repeated or unsupported API query parameters return 400 with `{ message, fields }`. A valid but unpublished/missing product ID returns 404. Empty or out-of-range pages return an empty `items` array while preserving the actual total. SQL values are parameterized, search wildcards are escaped, and sort expressions come from a fixed server-side allowlist.

### Dynamic options and admin writes

See [the complete dynamic option contract and migration guide](docs/catalog-options.md) for request examples, constraints, recovery and limits. `003_dynamic_options.sql` migrates existing selections without changing variant IDs, SKU, price, stock or image associations; inconsistent legacy data stops the entire migration before old columns are removed. Take a database backup and stop catalog writes before upgrading schema and code together.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/admin/products/categories` | All existing categories, including those without published products |
| POST | `/api/admin/products/categories` | Create a reusable category from `{ name, slug }`; returns 201 and `{ category: { id, name, slug } }` |
| GET | `/api/admin/products/:id` | Complete editable graph, including inactive variants, exact stock, image storage keys and `version` |
| POST | `/api/admin/products` | Transactionally create a complete product; returns 201 and `{ product }` |
| PUT | `/api/admin/products/:id` | Transactionally replace the editable graph using its latest `version`; returns `{ product }` |

All admin routes require a current admin session and use `Cache-Control: no-store`. Writes require JSON, same-origin and CSRF verification. PUT is a complete replacement, not a partial patch. Stable child IDs preserve variants and stock across edits. Stale versions return 409; invalid configurations return 400; duplicate slugs/SKUs/combinations return 409. Adding an option never generates purchasable variants automatically. The editor adds one explicit variant at a time. Category creation is available directly in the product creation flow. Image uploads remain outside this increment; use existing image storage keys.

The admin Products page has search, category, publication status, availability and sorting controls, all backed by URL state and API queries. Apply filters resets pagination; changing pages retains filters. Admin-specific query parameters are `status=draft|active|archived` and `availability=in-stock|out-of-stock`. Availability is based on active variants; products with no active variants are treated as out of stock. Public query contracts are unchanged.

New-product creation uses Details, Options, Variants, Images, then Review. The admin enters option names and allowed values, then explicitly adds the combinations to sell and their stock quantities. SEK prices accept comma or dot decimals and convert to integer minor units without floating-point currency arithmetic. Specifications use name/value rows. The product defaults to Draft and nothing is saved until the review is submitted. Inline category creation saves immediately and selects the new category; it remains reusable even if product creation is cancelled. Category names are unique ignoring case and surrounding whitespace, enforced by migration `004_category_names.sql`; ambiguous existing names stop migration without changing data. Product names in the admin catalog link to the existing edit route.

Editing uses the same detail, specification, option, variant and image controls in one form, with SEK price inputs and Draft, Active and Archived statuses. Existing child IDs, image associations and unchanged SKUs are retained. Existing non-text specification values retain their JSON types unless edited; edited values are saved as text. The editor validates the complete configuration before saving, retains drafts on save failures and warns before navigating away with unsaved changes or closing/reloading the tab. React Router's data router enables navigation blocking for links and browser history. Saving returns to the catalog with confirmation. A stale-version conflict disables saving until the admin explicitly confirms reloading the latest product; cancelling reload or a failed reload keeps local edits. Duplicate slug/SKU conflicts remain editable without a forced reload. No schema or environment changes are required.

Variant SKUs are optional in the editor and admin write API. Omit `sku`, or send an empty/whitespace-only string, to generate a stable `SL-` code from the full variant UUID on the server. Codes are generated before uniqueness validation and persisted with the variant; database uniqueness constraints still apply. Custom SKUs remain editable and are trimmed and validated (maximum 100 characters). Existing SKUs remain unchanged when editing unless explicitly replaced or cleared. Review shows "Generated on save" for automatic codes.

Products are bounded to 8 options, 100 values per option, 250 actual variants and 50 images. These limits are enforced by API validation and database checks, keeping complete detail/editor responses bounded. Catalog listings retain existing pagination and price/availability semantics, including the cheapest active variant even when it has no stock. Larger single-product configurations need a future paginated variant/resolution contract before increasing limits.

### Photographs and future uploads

Thirty-two curated Pexels photographs and 40 matching manufacturer shoe photographs are stored in `frontend/public/images/products/` and served under `/images/products/`. They are resized to at most 1000px, converted to WebP and stripped of metadata. The seed command requires no internet access. Source pages, photographers, retrieval date, rights information and transformations are recorded in `backend/seeds/photos.json` and the public `SOURCES.md`. Manufacturer photos remain copyrighted reference imagery for local development; no commercial license or brand relationship is implied. Review rights and replace them with approved supplier photography before selling actual goods.

PostgreSQL stores keys such as `products/everyday-white-sneaker.webp`, not image bytes. The product service resolves these to public image URLs. Future admin uploads will use persistent object storage through this boundary, not write into the frontend source or temporary server disk.

Before enabling uploads, implement server-enforced admin authorization and origin/CSRF checks for multipart requests (the existing JSON-only CSRF middleware cannot accept uploads unchanged). Allowlist raster formats, verify signatures, decode/re-encode images, remove metadata, generate storage names and cap file count, bytes and decoded pixels. Reject SVG/HTML, user-controlled paths and arbitrary remote image imports. Keep object-storage credentials server-side and record admin mutations in an audit trail. No upload surface is enabled in this milestone.

### Deployment requirements

Serve the frontend and API under the same HTTPS origin, applying security headers to frontend HTML and images as well as API responses. Keep credentialed cross-origin access closed unless explicit origins are required. Use a least-privilege runtime database role separate from the migration/administration role; the Docker initialization user in this local setup is not a production runtime role. Back up database and media before deployment. Review dependency advisories and configure deployment-specific proxy/rate-limit behavior. The seed command is blocked when `NODE_ENV=production`.

### Catalog checks

Backend integration tests use a separate randomly named PostgreSQL schema and cover seeds, catalog visibility, filtering/pagination, per-variant pricing and stock, invalid input and request throttling. Frontend tests cover browsing, option selection, URL filters, pagination and loading/empty/error states. Run `npm test`, `npm run lint` and `npm run build` from the root. Check narrow screens and keyboard focus in a browser before release.

Setup references: [Vite](https://vite.dev/guide/), [PostgreSQL Docker image](https://hub.docker.com/_/postgres), [pgAdmin container documentation](https://www.pgadmin.org/docs/pgadmin4/9.19/container_deployment.html).

## Storefront design notes

See [the storefront redesign notes](docs/storefront-redesign.md) for the responsive layout, filter scope, data limitations, and changed-file inventory.


## Storefront UI

The storefront uses a centered 1200px container with 16/24/32px responsive gutters. CSS custom properties in `frontend/src/styles/globals.css` define the palette, spacing, type scale and radii; `storefront.css` supplies shared controls and containers. Header, product-detail and cart styles remain beside their features. Native dialogs provide the mobile navigation and image zoom; native details elements provide product accordions. Motion respects `prefers-reduced-motion`.

Product recommendations use the real category catalog API, exclude the current product, and disappear when no alternatives are available. Photos use existing catalog assets, with a labeled fallback when missing. Shipping and returns copy makes no service promises for this demo. Checkout supports sandbox payments; the account Orders tab shows the customer's saved order history. Dark mode is not implemented.

## Account area

`/account` redirects to `/account/profile`. Profile, Addresses, Payment methods and Orders each have protected, refreshable routes under `/account`. Addresses supports PostgreSQL-backed add/list/select/default operations; Orders remains a UI-only empty state. Account components and styles live in `frontend/src/features/account/`, with address functionality in `frontend/src/features/addresses/`; route pages live in `frontend/src/pages/account/`. The desktop sidebar becomes a horizontally scrollable navigation bar below 768px.

Payment methods lives in `frontend/src/features/payments/`. **Add a card** opens a
sandbox-only dialog that requests a client token through the shared API client
(session cookies and CSRF), then lazily loads the `braintree-web` client and Hosted
Fields modules. Braintree owns the card number, expiry and CVV iframe inputs; raw
card values never enter Shoply's React state or API. The CVV input is masked and
fields have internal screen-reader labels and visible focus styles.

**Save card** calls `tokenize({ vault: false })`, then sends only the nonce to
`POST /api/payments/methods` using the shared API client. A TanStack mutation with
automatic retries disabled handles saving. On success, its returned masked card
is cached under the authenticated user, the saved-card query is invalidated to
refresh from the Vault, the dialog closes and a success notice
appears. Server-returned tokens identify cards in this cache; neither tokens nor
nonces are rendered. The nonce is cleared from mutation variables after settling,
and client tokens are cleared from mutation state after setup. No payment data is
stored in localStorage or sessionStorage.

The form handles setup/tokenization errors, verification rejection (422), expired
sessions (401), rate limits (429), and uncertain server/network failures. Each manual
retry tokenizes anew instead of reusing the prior nonce. While a submission is in
progress, the submit/cancel/close controls and Escape/backdrop dismissal are disabled
to prevent duplicate attempts. Closing before submission or leaving tears down
Hosted Fields, including instances that finish initializing after unmount. A pending
save cannot be undone by leaving. Late responses cannot populate another user's
cache after an account switch. The SDK requires network access to Braintree;
blocked third-party resources cause a retryable setup error.

Use only [Braintree sandbox test cards](https://developer.paypal.com/braintree/docs/guides/credit-cards/testing-go-live/node)
in this dialog. For a successful verification, use Visa `4111 1111 1111 1111`,
expiry `12/30` (or another future date) and CVV `123`. For a verification decline,
use Visa `4000 1111 1111 1115` with the same future expiry/test CVV. Sandbox fraud
rules can affect results, particularly if billing-address verification is required.
Checkout and purchase payments remain deferred.

The example cards and Preview state controls have been removed. The list loads
saved cards through `GET /api/payments/methods` whenever the payment page mounts,
including after returning from another tab or refreshing. `usePaymentMethods`
owns the query, scoped to the signed-in user, with request cancellation, no automatic
retries and no persistent browser storage. Saving cancels any in-flight list request,
merges the returned card without duplicate tokens, and invalidates the query to
reconcile with Braintree. Account switching cannot populate another user's cache.
Loading uses the existing skeleton rows; errors offer a safe message and retry
without claiming the list is empty. Each saved card has a Remove action with a confirmation dialog showing its brand and last four digits.
No new frontend environment variables are required. Tests stub the SDK/API to
cover saving and masked display, CSRF, verification errors, duplicate submission,
account switching, cancellation, late cleanup and Strict Mode.
Listing tests also cover ownership, empty/no-link reads, sanitized failures,
rate limits, fresh-mount persistence and retry after a list failure.

See [the payment refinement report](docs/payment-refinement.md) for the compact
page/modal design, SDK-driven inline feedback, copy inventory, and the pending
browser measurements for account-tab layout shifts.

Saved cards and the detected brand in Hosted Fields display matching local card
artwork (Visa, Mastercard, American Express, Discover, Diners Club, JCB, UnionPay
and Maestro), with a generic icon for unknown brands. These identify actual cards;
they do not imply that every network is enabled. Artwork provenance and the
upstream license are in `frontend/public/images/payment-brands/`.

Profile displays and edits the current user's email and phone. `PATCH /api/auth/me` accepts a nonempty object containing only `email` and/or `phoneNumber`, for example `{ "phoneNumber": "+12025550123" }`, and returns `{ "user": { ... } }` with the same public fields as `GET /api/auth/me`. It requires the session cookie, CSRF token and allowed Origin. Emails are normalized to lowercase and must be unique; phones must include `+` and a valid country code and are stored in E.164 format. Invalid input returns 400 with field errors, duplicate emails return 409, and unauthenticated requests return 401. The user ID always comes from the session. Successful saves update the shared auth query cache and PostgreSQL user record.

Email edits are saved as pendingEmail and only replace the login email after verification. Phone ownership verification remains deferred. Existing registration still requires email and a Swedish phone number; the profile UI supports missing values defensively, without changing registration or the database's required fields. Existing sign-out controls remain available. Email verification uses migration 009 and the existing SMTP configuration.


### Remove a saved card

`DELETE /api/payments/methods` accepts exactly `{ "token": "payment-method-token" }`
in JSON, with the session cookie, allowed Origin and CSRF header. The token stays
in the request body rather than a URL. The backend reads the session user's existing
Braintree customer link, verifies the selected card belongs to that customer, then
uses [Braintree Payment Method Delete](https://developer.paypal.com/braintree/docs/reference/request/payment-method/delete/node/).
It never creates a customer or accepts user/customer IDs from the browser. A missing
or foreign token returns the same 204 without deleting anything, making repeat
requests safe and avoiding disclosure of another customer's cards. Provider failures
return a sanitized 503; a timeout can happen after deletion, so the UI explains the
uncertain result and allows manual retry. Mutation requests are rate-limited.

Confirmation disables submission and dismissal while pending. The selected token,
not the last four digits, identifies the card. Success removes only that card from
the authenticated user's query cache, refreshes the Vault list and announces removal.
Account changes reset dialogs and prevent late responses from changing another
user's cache. Cancel sends no deletion request; failures keep the existing card
visible. No migrations, dependencies or configuration changes are needed.

### Checkout preview

The authenticated `/checkout` route is available from the cart's Checkout button.
It uses existing cart, saved-address and saved-card APIs. Customers can choose or
add an address through the address book, select an unexpired card locally, or add
a sandbox card through the existing Braintree Hosted Fields form. Address changes
persist using the existing delivery selection API; checkout card selection is
local to this page and resets on leaving it or switching accounts.

Reviewing checkout does not create orders, reserve inventory,
charge cards or clear the cart. Confirm order and pay creates an order and submits
a sandbox payment. The order summary displays the preview API's subtotal, delivery cost and total in SEK.
Totals are hidden while loading, refreshing or after an error; choosing a delivery
address is required. Arrival estimates are pending.
No new endpoints, migrations, environment variables or dependencies are required.

### Checkout preview backend scaffold

`POST /api/checkout/preview` is connected through the checkout routes, controller
and service. It requires an authenticated session, allowed Origin, JSON content
type and the existing CSRF cookie/header. The intended request is
`{ "addressId": "a-valid-uuid" }`. The controller requires exactly this field,
normalizes the UUID to lowercase, and rejects missing/invalid IDs, invalid body
shapes and extra fields with HTTP 400 and field errors. The service reads the
session user's cart through the cart module's public `getCart` service and rejects
empty carts with HTTP 400 (`Your cart is empty.`). If any item's `available` flag
is false (inactive product/variant or insufficient current stock), it returns HTTP
409 with a message and `details.unavailableItems`, an array of
`{ "itemId": "cart-item-uuid", "name": "Product name" }` for every unavailable item.
IDs refer to cart items, so the frontend can match individual cart rows.
before looking up the address. It then uses the addresses
module's public `getDeliveryAddress(userId, addressId)` service to look up the
address with both IDs. Missing and foreign addresses return the same HTTP 404
(`Delivery address not found.`). Valid requests with nonempty, available carts
and an owned address return HTTP 200 with
`{ "items": [...], "deliveryAddress": {...}, "currency": "SEK", "subtotalMinor": 34995, "deliveryMinor": 0, "totalMinor": 34995 }`.
Amounts are integer öre. Delivery is currently free, so the total equals the
current cart subtotal. Previewing does not create an order, reserve stock,
charge a payment or clear the cart.
The frontend calls this endpoint automatically on entering checkout once the
cart and selected delivery address are loaded, and rechecks when either changes.
A 409 response marks matching cart rows and shows one notice linking to the cart.
Other failures show an error with a Retry action. Results from an older cart
or address selection are ignored. Confirm order and pay uses the order and payment endpoints below.

### Order creation and stock reservation

`POST /api/orders` requires a session, allowed Origin, JSON body and CSRF
cookie/header. It accepts only `{ "addressId": "a-valid-uuid", "expectedTotalMinor": 34995 }`.
It also requires an `Idempotency-Key` header containing a UUID, normalized to
lowercase and passed into the order service. Missing or malformed keys return
400 with an `idempotencyKey` field error. Clients must reuse the key when retrying
the same submission and use a new key for a new submission. This step validates
the key and checks for an existing order scoped to the session user.
After validation, the controller calculates a SHA-256 `requestHash` from a fixed
JSON field order of the normalized `addressId` and `expectedTotalMinor`, and passes
it into the order service. The key itself is not hashed into the request contents.
Before reading the current address or cart, the service looks up the session
user's order by idempotency key. A matching stored hash returns HTTP 200 with
`{ "order": { "id": "uuid", "status": "pending_payment", "currency": "SEK",
"subtotalMinor": 34995, "deliveryMinor": 0, "totalMinor": 34995,
"deliveryAddress": {...}, "items": [...], "expiresAt": "...", "createdAt": "...", "updatedAt": "..." } }`.
Items contain stored snapshots, not current catalog data. Internal keys, hashes
and user IDs are not exposed. A different hash returns 409
(`This idempotency key was already used for a different request.`).
No match continues through normal validations. The hash does not include cart
contents; cart fingerprinting remains a subsequent step.
The expected total must be a nonnegative safe integer in öre. Invalid input returns
400 with field errors. Ownership is checked using the session user ID through
the addresses module; missing and foreign addresses both return 404
(`Delivery address not found.`). The session user's current cart is then checked:
empty carts return 400; unavailable products/variants or insufficient stock return
409 with the same `details.unavailableItems` item IDs and names as checkout preview.
The backend calculates the current total with free delivery. A different expected
total returns 409 (`Your checkout total has changed. Review your checkout before continuing.`)
with `details` containing `currency`, `subtotalMinor`, `deliveryMinor` and `totalMinor`.
Requests passing all checks create an order and return HTTP 200 using the same
serialized response shape as a replay. After the initial replay lookup,
new submissions use one database connection and transaction. The cart is locked
using the same lock as cart mutations, and idempotency is checked again after
acquiring it. A newly found matching order is returned and the transaction commits.
Otherwise the owned address is read with a shared lock, products are locked for
update in UUID order, variants are shared-locked in UUID order, and inventory
rows are locked for update in variant UUID order. Exclusive product locks match
the existing trigger that updates the parent product on inventory writes.
Cart availability and totals are reread on that connection
after locking. The transaction inserts a `pending_payment` order with address and
item snapshots, reserves stock using conditional decrements of `inventory.quantity`
in variant UUID order, clears only the customer's cart items, and commits. Cart
option text is stored as `{ "description": "Color: White" }`, or `{}` when empty.
Migration `016_order_item_products.sql` adds a persistent `order_items.product_id`
reference. New orders save it from the server-read cart alongside the variant ID;
existing items are backfilled through surviving variants. Historical items whose
variant was already deleted retain a null product reference. Removing a variant
does not clear the product reference, and referenced products must be archived
rather than deleted. A partial product index supports future purchase checks.
Reservation lifetime defaults to 15 minutes and can be changed through
`orderReservationMinutes` in `backend/modules/orders/order.constants.js`.
Any error rolls back all writes; a rollback failure preserves the original error
and discards the connection. Payment providers are not called during order creation.
The internal `cancelOrderAndRelease(orderId, reason)` service changes only pending
orders to `cancelled` and records the reason. In the same transaction it restores
uncancelled quantities from `order_items`, using the existing checkout lock order,
and marks those item quantities cancelled. Repeated cancellation returns
`{ cancelled: false }` without restoring stock again; successful cancellation
returns `{ cancelled: true }`. Missing orders and non-pending orders are no-ops.
Missing variant or inventory references cause a 409 and roll back cancellation
and all stock restoration so reconciliation failures are not silently ignored.
This service has no customer-facing endpoint; any future route must enforce
ownership.

The internal `markOrderPaid(orderId)` service must be called only after verifying
a successful provider payment. It locks the order, then conditionally changes an
unexpired `pending_payment` order to `paid`, without deducting stock again. The
expiry check uses database wall-clock time after acquiring the lock. It returns
`{ paid: true, alreadyPaid: false, refundRequired: false }` for the transition;
duplicate notifications for paid/confirmed/shipped/delivered orders return
`alreadyPaid: true`. Overdue pending, cancelled or expired orders remain unchanged
and return `{ paid: false, alreadyPaid: false, refundRequired: true }`, with a log
identifying the order for refund review. Payment finalization persists
`refund_required` on the payment attempt when necessary. Missing orders return
404. Provider calls run in the payments module; refunds remain manual.

`expirePendingOrders()` selects up to 50 overdue pending orders, oldest first,
and calls `cancelOrderAndRelease(id, 'expired')` for each. Individual failures are
logged and do not stop the rest of the batch. The API server starts a simple
interval scheduler, with the first sweep after 60 seconds; configure its cadence
through `orderExpiryIntervalMs` in `order.constants.js`. Sweeps do not overlap
within a process, and shutdown stops the timer and waits for an active sweep
before closing the database pool. Paid orders are excluded; concurrent payment
and cancellation serialize through the order row and status guards. Run
`npm --prefix backend run migrate` before starting the updated API server.
The frontend order placement button submits sandbox payments.

### Payment attempt storage

Migration `012_payments.sql` adds `payments`, with one row per payment attempt
linked to an order. It stores an integer SEK amount snapshot, request hash,
idempotency key, provider transaction ID/status, sanitized failure code and
timestamps. Attempt statuses are `processing` (the default), `succeeded`,
`declined`, `unknown` and `refund_required`.
`UNIQUE (order_id, idempotency_key)` identifies retries. A partial unique index
allows only one processing, unknown, successful or refund-review attempt per
order, while declined attempts remain as history and permit another attempt.
Provider transaction IDs are unique when present. Orders with payment history
cannot be deleted through the foreign key. No card numbers or CVVs are stored.
Run `npm --prefix backend run migrate` to apply the migration.

### Sandbox order payments

Checkout supports a saved card or a new card without saving it. Hosted Fields
tokenizes new cards directly with Braintree; card numbers and CVVs never enter
React state or Shoply's API. The client first creates an order, then sends a
separate payment request using the returned ID. See
[the checkout payment guide](docs/checkout-payments.md) for the flow and API contract.

Successful payments redirect to `/checkout/success/:orderId`, an authenticated
confirmation page that reloads the owned order from the backend. It shows item
photos when available, purchased names/options/quantities/prices, delivery address,
subtotal, delivery cost and total paid. Photos come from the current catalog;
purchase details remain stored snapshots. Pending, failed and refund-review
payments do not display success. Successful confirmation clears only that
order's saved checkout intent, allowing another checkout without a manual reset.

Set `BRAINTREE_MERCHANT_ACCOUNT_ID` in the root `.env` to an active sandbox merchant
account configured for **SEK**. The existing merchant ID/public/private key
settings remain required. The payment service verifies the account currency
before charging; it never treats a SEK amount as EUR. Restart the backend after
changing configuration. A missing or incompatible account blocks charging with
a sanitized 503. Sandbox merchant account creation may require the Braintree
Control Panel; the create-for-currency API requires OAuth onboarding.

`POST /api/payments/orders/:orderId` requires session authentication, Origin,
JSON, CSRF and a UUID `Idempotency-Key`. Its body accepts exactly one of
`paymentMethodToken` or `paymentMethodNonce`. Amount/currency come from the order.
Processing/unknown outcomes return 202; terminal results return 200 with
`{ order, payment }`. A definite decline is a payment status, not an HTTP error.
Validation, ownership and expiry errors use 400, 404 and 409; an unavailable or
foreign saved card returns 422. All responses exclude provider transaction data,
card credentials and hashes, and use `Cache-Control: no-store`.

`GET /api/payments/orders/:orderId` reads the owner's stored order and latest
payment. `POST /api/payments/orders/:orderId/reconcile` accepts `{}` with the same
mutation protections and looks up the existing provider transaction. It never
creates another charge. A timeout or empty provider search remains uncertain
and blocks a new attempt. Use Check payment status to recover. Checkout retains
only order IDs, idempotency keys and the original order input in per-user
`sessionStorage` for refresh recovery; card tokens/nonces stay in memory.

The order and payment success updates share a short database transaction.
External provider calls happen after the attempt is committed and before
finalization, with no database locks held. Definitive declines allow a new
attempt on the same unexpired order. Late accepted payments are persisted as
`refund_required`; refund/void execution is still manual. This is a sandbox card
flow without 3D Secure, automatic final-settlement monitoring or a refund worker.

### Account order history

`/account/orders` displays persisted order cards with dates, recipient names,
SEK totals, current product photos, purchased item snapshots and actual order
statuses. Search, date filters, pagination and the Not yet sent view use URL
state. Paid orders link to their confirmation overview. Buy again, View
transactions, Invoice, tracking and review controls are disabled
placeholders labelled as coming soon; they do not send requests.

`GET /api/orders` requires authentication, uses only the session user's ID and
returns `Cache-Control: no-store`. Query parameters are `q` (up to 120 characters,
matches order ID or purchased item name), `period` (`3`, `6`, `12`, or `all`,
default `3` months), `tab` (`all` or `unsent`), and `page` (positive integer up to
10000). Unsent includes pending-payment, paid and confirmed orders. Responses
contain `{ orders, pagination: { page, limit: 20, total, totalPages } }`. Invalid
filters or extra parameters return 400. No client-supplied user ID is accepted,
and internal idempotency keys/hashes are not exposed.

### Customer order cancellation

Select Cancel order on an eligible unpaid, paid or confirmed order, confirm in the dialog, and wait for the
server response. Successful cancellation navigates to
`/account/orders/:orderId/cancelled`. This authenticated page fetches the saved
order status on opening/refresh; it shows a different message if the order is not
cancelled, and offers retry for loading errors. The dialog disables submission
and dismissal while a cancellation is pending and keeps errors visible for retry.
Order queries are invalidated after success or a payment conflict.

`POST /api/orders/:orderId/cancel` requires a session, allowed Origin,
`Content-Type: application/json`, CSRF cookie/header and the body `{}`. UUIDs are
validated and normalized. Unexpected body fields return 400; missing/foreign
orders return the same 404. For `pending_payment`, any payment attempt other than
a definite decline blocks cancellation with 409. Paid or confirmed orders use the
payment-reversal flow below. Shipped/delivered orders and uncertain payment
charges return 409. The browser never submits a payment amount or provider ID.

The transaction locks the owned order using `SELECT ... FOR UPDATE`, matching the
lock used to claim payment attempts. A payments public service checks attempts
using the same transaction. Shared cancellation logic updates the order, restores
only un-cancelled purchased quantities in the existing inventory lock order, and
marks item quantities cancelled. All changes roll back on failure. Repeated or
concurrent cancellation of an already-cancelled owned order returns 200 without
restoring stock twice. The server sets the reason to `customer_requested`.

```json
{ "order": { "id": "<order UUID>", "status": "cancelled" }, "message": "Your order has been cancelled." }
```

`GET /api/orders/:orderId` requires a session, returns `{ order }` using purchased
snapshots, and returns 404 for missing/foreign orders. Both endpoints use
`Cache-Control: no-store`. Existing automatic-expiry cancellation is preserved.
Unpaid cancellation needs no provider reversal. The paid-order extension adds
migration 013 described below; no new environment settings or cancellation emails
are introduced.

### Full paid-order cancellation (Phase 1)

Apply `013_paid_order_cancellations.sql` with `npm run db:migrate` and restart the
API. Braintree remains sandbox-only. The same `POST /api/orders/:orderId/cancel`
and empty JSON body handle full paid-order cancellation. Individual-item
cancellation and partial refunds are not implemented in this phase.

1. `cancelOwnedOrder()` checks ownership and selects the unpaid or paid flow.
2. `cancelPaidOwnedOrder()` locks the owned order in a short transaction. Only
   paid/confirmed orders that have not shipped qualify. A payments public service
   requires a successful recorded charge, matching order total/currency and an
   existing provider transaction ID. The request is saved before contacting Braintree.
3. `planPaymentReversal()` fetches and validates the sale's ID, original payment
   attempt reference, amount, currency, merchant account and type. Authorized or
   submitted-for-settlement sales use void. PayPal settlement-pending sales can
   also use void. Settling/settled sales without existing refunds use full refund.
   Unsupported, manually refunded or mismatched transactions require review.
   These follow Braintree's [void](https://developer.paypal.com/braintree/docs/reference/request/transaction/void/node)
   and [refund](https://developer.paypal.com/braintree/docs/reference/request/transaction/refund/node)
   rules.
4. `claimDispatch()` atomically changes requested to unknown and saves the action
   before submission. Exactly one caller can dispatch; concurrent requests reuse
   the recorded operation. No database transaction/row lock spans provider calls.
5. `submitPaymentReversal()` uses the stored sale ID. Refund amount is the complete
   charge in integer minor units, formatted for Braintree at the boundary. Refunds
   carry the cancellation UUID as `orderId` for later correlation. This is a
   lookup reference, not provider-side idempotency.
6. A verified provider response is saved as accepted in its own database write.
   `finalize()` then locks the order, restores its remaining purchased quantities,
   marks the order/items cancelled and completes the cancellation record in one
   transaction. Original order totals, purchased prices and the successful charge
   record remain intact. The cancellation record documents the reversal separately.
7. The browser invalidates order queries and opens the cancellation details page.
   Voids show authorization-release wording. Refunds show "Refund submitted" and
   explain that bank processing is still required.

#### Database changes

Migration 013 adds **one table**, `order_cancellations`, with:

| Column | Meaning |
| --- | --- |
| `id` | Cancellation attempt UUID; also the refund correlation reference |
| `order_id` / `payment_id` | Foreign keys linking the order and original charge |
| `amount_minor` / `currency` | Server-derived full reversal amount; positive integer and SEK |
| `action` | `void` or `refund`, initially NULL until dispatch |
| `status` | `requested`, `unknown`, `accepted`, `completed`, or `failed` |
| `provider_reversal_id` | Sale ID for a void, or the new credit transaction ID for a refund |
| `provider_status` | Last verified provider status at reversal acceptance/rejection |
| `created_at` / `updated_at` | Creation and latest state-update times |

A partial unique index allows only one non-failed cancellation per order. Failed
attempts remain as history; an explicit retry creates a new UUID. A second index
supports loading the latest attempt. Checks reject invalid states/currencies,
nonpositive amounts, missing actions for dispatched requests, and missing provider
references for accepted/completed requests. Existing `orders`, `order_items`,
`payments` and `inventory` schemas are unchanged.

#### Uncertainty and recovery

The API returns 200 after cancellation completes, 202 while the provider outcome
is uncertain, and 409 after definite provider rejection or eligibility conflicts.
A provider lookup failure before dispatch returns sanitized 503 and leaves the
request safe to submit later. An ambiguous/malformed submit response or timeout
leaves `unknown`: the order stays active and inventory stays reserved.

On **Check cancellation status**, the same endpoint reconciles the existing
operation using read-only Braintree calls. A void is recovered by finding the
original sale in voided status. A refund is found by cancellation `orderId` and
must match its original sale, amount, currency, merchant account and credit type.
No/ambiguous matches never authorize another refund. If a crash occurs after the
dispatch claim but before the request actually reaches Braintree, the outcome can
remain unknown and needs manual review; this conservative behavior prevents
duplicate refunds. There is no automatic reversal retry worker.

If provider acceptance was recorded but inventory finalization fails, the request
stays accepted. A later check retries only the local transaction. It does not
reverse the payment again. Repeated checks of a completed cancellation return the
saved result without another reversal or stock increment.

`GET /api/orders/:orderId` includes an optional `cancellation` summary with ID,
status, action, amountMinor, currency and providerStatus. It does not expose the
provider reversal ID. The confirmation page reloads this state on refresh and
offers checking/retrying when appropriate. Future fulfillment operations must
coordinate with active cancellation records before shipping.

Tests use isolated PostgreSQL schemas and mocked Braintree responses, including
concurrency, provider rejection/timeouts, read-only recovery and inventory rollback.
No real sandbox reversal has been performed by these tests. Final bank settlement
and late refund settlement failures are not automatically monitored; completed
means provider acceptance plus local cancellation, not confirmed receipt of funds.

### Admin order management

`/admin/orders` lists saved orders across customers. Search matches an order ID
(including its displayed eight-character prefix), customer name or email. Order
and payment status filters and pagination are stored in the URL. Results are
newest first, with 20 orders per page. Each row links to `/admin/orders/:orderId`,
which displays purchased item snapshots, totals, the saved delivery address,
customer contact information, payment attempts and cancellation payment history.

Both endpoints below require an authenticated admin session, return
`Cache-Control: no-store`, and support only reads:

- `GET /api/admin/orders?q=Alex&status=shipped&paymentStatus=succeeded&page=1`
  returns `{ orders: [...], pagination: { page, limit: 20, total, totalPages } }`.
  Each summary contains `id`, `status`, `currency`, `totalMinor`, `createdAt`,
  `itemCount`, `paymentStatus`, and `customer: { id, firstName, lastName, email }`.
- `GET /api/admin/orders/:orderId` returns `{ order }`, adding `subtotalMinor`,
  `deliveryMinor`, `deliveryAddress`, `updatedAt`, `items`, `payments`, and
  `reversals`, and `shipment`. Missing orders return 404; malformed IDs or filters return 400.
  Guests receive 401 and customer accounts receive 403 on both endpoints.

Order statuses: `pending_payment`, `paid`, `confirmed`, `shipped`, `delivered`,
`cancelled`, `expired`. Payment statuses: `not_recorded`, `processing`, `succeeded`,
`declined`, `unknown`, `refund_required`, `refunded`, `voided`. Both filters default
to `all`; search is limited to 120 characters and pages to 1–10000. Literal `%`
and `_` in searches do not act as SQL wildcards.

Payment status reflects the latest saved attempt, overridden by a completed
refund/void record. `refunded` is displayed as “Refund submitted”: this records
provider acceptance, not receipt of funds by the customer. Provider credentials,
transaction IDs, request hashes and idempotency keys are excluded from responses.
These read endpoints do not contact payment providers or carriers.

#### Mark an order as shipped

Apply migrations with `npm run db:migrate`. Migration `014_order_shipments.sql`
adds nullable `shipping_carrier`, `tracking_number`, `shipped_at`, and `shipped_by`
fields to orders, with an all-or-none constraint and an actor foreign key.
Historical shipped orders without saved shipment details remain readable.
No new environment variables are required.

The admin order detail page offers a carrier/tracking form for eligible orders.
Submitting the form first opens a confirmation dialog; it does not send a mutation
until the admin confirms. Saving disables repeat submission. Saved shipment details
are shown after success. Later corrections use the separate audited endpoint below.

```http
POST /api/admin/orders/:orderId/ship
Content-Type: application/json
X-CSRF-Token: <session CSRF token>

{"carrier":"PostNord","trackingNumber":"ABC123456789"}
```

An authenticated admin session, the allowed origin and valid CSRF token are
required. The strict JSON body accepts only `carrier` (trimmed, 1–100 characters,
no control/format characters) and `trackingNumber` (trimmed, 1–120 characters,
letters/numbers with optional spaces, dots, underscores, slashes and hyphens).
Tracking numbers must begin with a letter or number. Validation returns 400;
authentication/authorization/CSRF failures return 401/403; missing orders return 404;
ineligible or conflicting shipments return 409.

The request follows `admin-order.routes.js` → `controller.ship()` →
`validateOrderId()` / `validateShipment()` → `shipAdminOrder()` →
`lockOrderForShipment()` → `hasBlockingCancellation()` →
the payments module's public `assertPaymentAllowsShipment()` →
`saveOrderShipment()`. The service holds the same order row lock as cancellation
and payment finalization, inside one transaction. It allows only `paid` or
`confirmed` orders with an identified successful saved payment matching the amount
and currency. Any non-failed cancellation/reversal blocks shipping. No provider
request is made. Status, carrier, tracking number, timestamp and the authenticated
admin's ID are committed together. Shipping does not change stock or order totals.

Success returns 200 with `{ order: { id, status, shipment: { carrier,
trackingNumber, shippedAt, shippedBy } } }`. Identical retries return the original
shipment and retain its date and actor, including if the saved status later becomes
`delivered`. Different details cannot overwrite an existing shipment. Concurrent
requests serialize on the order lock. If cancellation claims the order first,
shipping is blocked; if shipping commits first, cancellation is rejected.

Admin details include `shipment` with the actor ID. The existing owned customer
order detail/history endpoints include only `{ carrier, trackingNumber, shippedAt }`
(or `null`), never the actor ID. Track order displays these saved details and the
recorded shipment date, highlights Shipped, and enables copying the number with
accessible success/failure feedback. Before shipment details exist, the existing
clearly labelled preview remains. There are no live carrier integrations, tracking
lookups, polling, automatic delivery updates, estimates or shipment notifications.

#### Manually confirm delivery

Admins can select **Mark as delivered** in the order's Shipment panel and confirm
after verifying delivery. `POST /api/admin/orders/:orderId/deliver` requires an
admin session, the usual Origin/CSRF checks, and an empty JSON object `{}`.
Invalid IDs/bodies return 400, unauthenticated/unauthorized requests 401/403,
missing orders 404, and orders without a recorded shipment in `shipped` status 409.
Already delivered orders return 200 without changing the saved confirmation.

Migration `017_order_deliveries.sql` adds `delivered_at` and `delivered_by`.
The service locks the order in a transaction, changes its status to `delivered`,
and records the server timestamp and authenticated admin together. Concurrent
confirmations retain the first actor/date. Totals, items, payment, stock and
shipment details are preserved. Admin account deletion also checks delivery
history. Existing delivered orders keep null confirmation fields; no date or
actor is invented for historical data.

Success returns `{ order: { id, status: "delivered", shipment: {...} } }`.
The shipment includes `deliveredAt` when recorded and `deliveredBy` for admins
only. Customer order detail/history reads expose the date but never the actor ID.
The admin UI refreshes order lists/details and the dashboard. This remains a
manual confirmation, with no carrier integration or automatic delivery updates.

#### Correct saved shipment details

Admins can edit a recorded shipment on a `shipped` or `delivered` order. The form
requires a reason and previews previous/new values before sending a request:

```http
PATCH /api/admin/orders/:orderId/shipment
Content-Type: application/json
X-CSRF-Token: <session CSRF token>
Idempotency-Key: <UUID retained for retries of this correction>

{"carrier":"PostNord","trackingNumber":"CORRECT-123","reason":"Corrected a typing error","expectedVersion":1}
```

The carrier/tracking rules match initial shipping. The trimmed reason must contain
1–500 characters; `expectedVersion` is a positive integer. Unexpected fields and
missing/invalid retry keys return 400. Authentication, admin role and CSRF are
enforced. Unknown orders return 404, unshipped orders or stale versions return
409, and a request with no carrier/tracking change returns 400.

Migration `015_shipment_corrections.sql` adds `shipment_version` (existing recorded
shipments start at 1; unrecorded shipments at 0) and an append-only-through-the-API
`shipment_corrections` table. `correctShipment()` validates the request and calls
`correctAdminShipment()`, which locks the order, checks an existing retry record,
validates eligibility/version, inserts the before/after audit record and updates
the shipment in one transaction. Status, original `shipped_at`/`shipped_by`, stock,
payments and totals remain unchanged. A correction preserves its admin identity,
reason, timestamp and revision numbers. There are no correction edit/delete APIs.

Success returns `{ order: { id, status, shipment }, correctionId }`. The admin
shipment includes `version`; admin details include `shipmentCorrections` (latest
50, newest first), with previous/new fields, reason, actor ID/name and date.
Customer reads expose only the current public shipment details, never versions,
reasons or staff identities. Track order automatically uses the corrected values
on its next normal read; there is no polling or notification.

Only one competing edit of a version can succeed. An identical request with the
same key creates no duplicate history entry and returns the current shipment,
even if a newer correction has since been saved; it never restores old values.
Reusing a key with a different payload or actor returns 409. Network retries retain
the same key; a version conflict offers reloading and reviewing a new correction.

### Admin dashboard

`/admin` is a responsive dashboard backed by `GET /api/admin/dashboard?days=30`.
The endpoint requires an admin session and sends `Cache-Control: no-store`.
Only `days=7`, `30` (default), or `90` is accepted; invalid/extra filters return 400.
The selected period is stored in the page URL. Reads and manual refresh do not
contact payment providers, carriers or any external analytics service.

The API returns `{ period, orders, products, payments }`. `period` includes days,
start/end timestamps and `timezone: 'Europe/Stockholm'`. Periods start at midnight
in Stockholm, include today, and end at the reporting timestamp. The dashboard
service composes public order, product and payment overview services; each module
owns its queries. It adds no analytics tables or background jobs.

- **Selected period:** order count, distinct purchasing customers, a zero-filled
  daily order chart with an accessible data table, order-status distribution,
  gross successful saved payment-attempt value (by attempt creation date), and
  completed refund-request value (by completion update date).
- **Current store totals:** active/draft/archived products and categories;
  low-stock active variants (1–5 units) and out-of-stock active variants (0 units,
  including missing inventory) on active products; orders ready to ship using the
  same saved-payment and cancellation conditions as shipping; orders awaiting
  payment; distinct orders with unknown/refund-review payments; pending
  cancellation requests.
- **Recent work:** latest five orders across all dates and up to five active
  variant stock alerts, lowest stock first, with links to orders/products.

Payment figures are saved records, not profit or bank settlement confirmation.
Successful payments are gross before refunds/voids; refunds submitted do not prove
receipt of funds by customers. There are no invented growth percentages or sample
metrics in the production path. Loading, unavailable and empty-store states are
distinct; failures never silently render zero totals.

### Customer product reviews

Migration `018_reviews.sql` creates verified-purchase reviews. An authenticated
customer can review a product only when their order history contains a delivered
order item with that product's saved ID and `quantity > cancelled_quantity`.
The server selects the qualifying item and reviewer from the session; clients
cannot supply reviewer, verification or purchase identifiers. A database unique
constraint on `(user_id, product_id)` prevents concurrent duplicate submissions.
Reviews cover the product across variants. Deleting a review permits writing a
new one if the customer remains eligible. No sample reviews are seeded.

| Endpoint | Contract |
| --- | --- |
| `GET /api/products/:productId/reviews` | Public list, `summary: { count, average }`, pagination |
| `GET /api/products/:productId/reviews/eligibility` | Signed-in user's `{ eligible, review }` |
| `POST /api/products/:productId/reviews` | `{ rating: 1..5, title: "optional", body: "10–3000 characters" }`; returns 201 `{ id }` |
| `GET /api/reviews/mine` | Current user's reviews, including hidden reviews |
| `PATCH /api/reviews/:id` | Same review fields; owner only |
| `DELETE /api/reviews/:id` | Owner only; removes the review and rating |
| `GET /api/admin/reviews` | Admin review list, including hidden content |
| `PATCH /api/admin/reviews/:id` | Admin-only `{ hidden: true/false, reason: "1–500 characters" }` |

Lists accept `page` (1–10000, 10 items/page) and `sort` (`newest`, `highest`,
`lowest`), with stable ID tie-breakers. Titles are trimmed and at most 120
characters; bodies are plain text. Unknown fields and invalid input return 400;
authentication/authorization failures return 401/403; foreign/missing reviews
return 404; duplicate submissions return 409. Customer mutations require existing
Origin/JSON/CSRF checks and are rate limited to 30 per 15 minutes per IP. Private
responses use `Cache-Control: no-store`.

Catalog cards and product details receive `reviewSummary` directly in product
responses (batched, without one request per card). Public averages and lists
exclude hidden reviews. Public authors use first name and last initial; emails,
user IDs and order identifiers are never returned. Moderation records the latest
admin, reason and date, without changing customer text/ratings. Editing hidden
content does not automatically publish it again.

Product details include a review list, sort control and eligible review form.
Delivered order items link to the product's review section. **Account → My
reviews** supports editing and confirmed deletion; **Admin → Reviews** supports
hiding/restoring with a reason. Successful changes refresh reviews, eligibility,
product summaries and order queries. Empty, loading and retry states are included.

## Production deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for the separate production Docker stack using existing Nginx, PostgreSQL and Redis infrastructure. Local development configuration is unchanged.
