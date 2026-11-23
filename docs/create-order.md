# createOrder: structure and main decisions

`createOrder(userId, input)` creates a pending order and reserves its stock in one
PostgreSQL transaction. It lives in
[`backend/modules/orders/order.service.js`](../backend/modules/orders/order.service.js).
This document explains the creation flow and the reasons behind its structure.

## Where the code belongs

| Layer/module | Responsibility | Why |
|---|---|---|
| [Order routes](../backend/modules/orders/order.routes.js) | Require authentication and mutation protection; set `Cache-Control: no-store`. | Apply HTTP protections before business logic runs. |
| [Order controller](../backend/modules/orders/order.controller.js) | Validate input, hash the normalized request, take the user ID from authentication, and return the result. | Keep HTTP handling small and keep ownership outside client control. |
| [Order service](../backend/modules/orders/order.service.js) | Coordinate validation, snapshots, stock reservation, cart clearing, and the transaction. | Placing an order spans several modules and needs one owner for commit/rollback. |
| [Order repository](../backend/modules/orders/order.repository.js) | Look up orders, insert orders/items, and read stored snapshots. | Keep order SQL together. |
| [Cart public API](../backend/modules/cart/index.js) | Lock/read the customer's cart and clear its items. | The cart module owns cart SQL. |
| [Products public API](../backend/modules/products/index.js) | Lock catalog/inventory rows and reserve stock. | The products module already owns inventory queries and checkout stock locks. |
| [Addresses public API](../backend/modules/addresses/index.js) | Find and lock an address owned by the customer. | Reuse the address module's ownership checks. |

The order service decides **when** stock is reserved. The products service and
repository perform the inventory update. Calls between modules are ordinary
JavaScript service calls through `index.js`; they share the transaction client.

## Creation flow

The endpoint is `POST /api/orders`. Its JSON body contains only `addressId` and
`expectedTotalMinor`; a UUID `Idempotency-Key` is supplied in the header. The
[validator](../backend/modules/orders/order.validation.js) normalizes UUIDs and
rejects extra body fields. The service receives the authenticated user's ID.

1. Look up an existing order by user ID and idempotency key. Return its stored
   snapshots when the request hash matches; return 409 when it does not.
2. Borrow a connection from the pool and begin a transaction.
3. Lock the customer's cart, then check idempotency again.
4. Read the customer's delivery address with a shared lock and retain its snapshot.
5. Lock the relevant products, variants, and inventory; read current cart data.
6. Reject an empty cart, unavailable items, or a changed expected total.
7. Insert a `pending_payment` order and its item snapshots.
8. Prepare the response using the existing order replay/serialization function.
9. Reserve stock, clear that customer's cart items, and commit.
10. Return the prepared response and release the connection.

The response is returned only after commit succeeds. Preparing it earlier keeps
the stock decrement late in the transaction and uses the same response shape for
creation and retries.

## One connection and one transaction

Every query within the transaction uses the same `client` obtained from
`pool.connect()`. Repository writes receive that client; reads that accept a
query function receive `client.query.bind(client)`.

`pool.query()` could choose another connection, so it cannot be used for these
transactional operations. The initial idempotency lookup is intentionally outside
the transaction and uses the pool normally.

Order insertion, item insertion, stock deduction, and cart clearing commit
together. If any step fails, rollback removes all of those changes. For example,
a failed cart clear must undo an already completed stock decrement too.

The service owns `BEGIN`, `COMMIT`, `ROLLBACK`, and connection release. Its helpers
do not commit independently. If rollback itself fails, the service preserves the
original error and discards the connection with `client.release(rollbackError)`.

## Idempotency protects retries

An HTTP request can succeed even when its response never reaches the browser.
Retrying with the same key must return the existing order instead of reserving
stock again.

The database enforces `UNIQUE (user_id, idempotency_key)`. The
[request hash](../backend/modules/orders/order.request.js) is SHA-256 over a fixed
JSON field order containing normalized `addressId` and `expectedTotalMinor`.
Reusing a key with different request contents returns 409.

There are two lookups because another request may create the order while this
request waits for the cart lock. Checking again after obtaining that lock lets
the waiting request replay the committed order before inspecting the now-empty
cart. Existing orders can also be replayed when the current address or catalog
has changed.

The hash does not include cart contents. This is the current contract: the same
key and matching address/expected total identify the original submission. A new
purchase needs a new key. Replay reads the persisted order's current status and
stored purchase snapshots; it does not rebuild the purchase from the cart.

## Locking and concurrent requests

The cart upsert takes a row lock, serializing checkout and cart mutations for the
same customer. The address uses `FOR SHARE` so it cannot be changed or removed
while its snapshot is being captured.

Checkout then locks:

1. Parent products with `FOR UPDATE`, ordered by product UUID.
2. Product variants with `FOR SHARE`, ordered by variant UUID.
3. Inventory with `FOR UPDATE`, ordered by variant UUID.

Inventory writes trigger an update of the parent product. Locking parents first
matches that relationship; consistent ordering reduces deadlock risk when
multiple orders share products. Existing checkout locking is retained.

Different requests can use different pool connections and progress concurrently.
They wait when they need conflicting row locks, or when the pool is full. The
pool currently allows 10 connections. Even different variants of the same parent
product can contend on that parent's exclusive lock.

The transaction uses PostgreSQL's default `READ COMMITTED` isolation. Explicit
locks protect the cart and catalog data being checked, and the conditional stock
update provides the final stock check. Higher isolation is not required for this
flow.

## Reserve stock with a conditional update

Stock belongs to `inventory.quantity`, keyed by `variant_id`. There is no
`products.stock` column in this codebase. `reserveStock(client, items)` sorts a
copy of the items by variant UUID and performs this update once per item:

```sql
UPDATE inventory
SET quantity = quantity - $2, updated_at = now()
WHERE variant_id = $1 AND quantity >= $2;
```

The update checks and deducts stock atomically. We do not read a quantity into
JavaScript and later write a calculated replacement. The existing
`CHECK (quantity >= 0)` is an additional database constraint.

If `rowCount` is zero, reservation throws the existing 409 availability error,
including `details.unavailableItems: [{ itemId, name }]`. Earlier deductions in
the same order are rolled back too. The earlier cart availability check gives
useful feedback, while this update still enforces the stock condition.

Reservation runs near commit, immediately before cart clearing. However, checkout
already acquired inventory locks earlier; placing the decrement late does not
mean those locks are acquired late.

Here, a reservation means reducing available inventory. There is no separate
reservation table or reserved-quantity column. The pending order and its item
snapshots record what must later be kept after payment or restored on cancellation.

## Trust backend prices and store snapshots

The backend reads current variant prices and quantities from the database. The
client's `expectedTotalMinor` is a comparison against that calculation, not an
authoritative price. Delivery is currently zero. A mismatch returns 409 with the
new subtotal, delivery amount, total, and currency so the customer can review it.

Amounts use integer minor units: for SEK, 100 minor units equals 1 krona. The
database also checks that the order total equals subtotal plus delivery.

The order stores a delivery-address JSON snapshot. Order items store variant ID,
product name, SKU, options, quantity, and unit price. This keeps the purchase
record meaningful when the cart is cleared or catalog/address data later changes.
Cart options currently arrive as display text, so they are saved as
`{ "description": "Color: White" }`, or `{}` when empty, matching the JSON-object
constraint. The variant reference can become null after deletion; the name, SKU,
options, quantity, and price snapshots remain.

## Pending payment keeps external calls outside the transaction

Creation sets `status = 'pending_payment'` and an `expires_at` value. The lifetime
defaults to 15 minutes through `orderReservationMinutes` in
[`order.constants.js`](../backend/modules/orders/order.constants.js). The service
calculates the expiry immediately before inserting the order.

No payment-provider call runs inside `createOrder`. Database locks must not stay
open while waiting for an external network request. Payment integration calls
the provider after order creation commits, then uses the shared paid-transition
rules only after verifying successful payment. Its finalization calls
`markOrderPaidInTransaction(client, orderId)` so the order and payment outcome
commit together; `markOrderPaid(orderId)` remains the standalone wrapper.

The existing expiry scheduler calls `cancelOrderAndRelease(id, 'expired')` for
overdue pending orders. It restores stock from order items rather than the cart.
Paid orders retain the stock deduction. The payments module now calls Braintree
outside the order transaction and uses the order module's paid transition during
atomic payment finalization. These order services do not charge or refund a card
themselves. See [checkout payments](checkout-payments.md) for the integration.

## Verification and remaining work

The relevant tests cover creation, snapshot responses, idempotent replay, cart
ownership, price/availability validation, checkout locks, conditional stock
updates, transaction rollback, and preservation of the original error when
rollback fails. See [orders.test.js](../backend/tests/orders.test.js),
[orders.repository.test.js](../backend/tests/orders.repository.test.js),
[orders.schema.test.js](../backend/tests/orders.schema.test.js), and
[products.stock.test.js](../backend/tests/products.stock.test.js).

The migrations are [010_orders.sql](../backend/migrations/010_orders.sql) and
[011_order_reservations.sql](../backend/migrations/011_order_reservations.sql).
Apply migrations before running the updated API:

```sh
npm --prefix backend run migrate
```

The planned stock-50/200-orders concurrency stress test remains future work.
The frontend now submits sandbox payments; a SEK sandbox merchant account must
be configured. Refund execution and a stock-movement audit table remain pending.
