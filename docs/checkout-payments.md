# Sandbox checkout payments

Checkout creates an order first, then pays for that order. Stock reservation and
payment are separate operations because PostgreSQL cannot share a transaction
with Braintree. This implementation uses Braintree's sandbox only.

## The flow to understand

1. The customer chooses a saved card or **Use a new card without saving**.
   For a new card, Hosted Fields sends the details directly to Braintree and
   returns a single-use nonce. Shoply never receives the card number or CVV.
2. **Confirm order and pay** sends `POST /api/orders` with the selected address,
   expected total and an order idempotency key. `createOrder` rechecks prices and
   stock, inserts snapshots, reserves stock, clears the cart and commits.
3. The frontend receives the order ID and sends
   `POST /api/payments/orders/:orderId` with a separate payment-attempt key and
   either the saved-card token or the new-card nonce.
4. The backend locks the owned order, checks expiry and existing attempts, and
   inserts a `processing` payment attempt. It commits before any provider call.
5. Outside the transaction, it checks the configured merchant currency and saved
   card ownership when applicable, then calls Braintree with the stored order
   amount. The new-card flow explicitly disables saving to the Vault.
6. A short final transaction locks the order again. Accepted payments change the
   order to `paid` and the attempt to `succeeded` together. Stock is not deducted
   again. If the order expired or was cancelled during the network call, the
   attempt becomes `refund_required` instead.
7. The UI shows payment acceptance, a retryable decline, an uncertain result, or
   refund-review guidance. It refreshes the cart after creating the order.

An order can have several payment attempts. A declined attempt does not create
another order or reserve more stock. The customer can try another payment while
the original order is still pending and unexpired.

## Why there are three phases

| Phase | Database transaction? | Purpose |
|---|---|---|
| Claim an attempt | Yes, short | Serialize payment submissions and save the amount/request identity. |
| Call Braintree | No | Avoid holding database connections/locks during external network waits. |
| Finalize the outcome | Yes, short | Save the payment result and paid transition atomically. |

If Braintree accepts payment but database finalization fails, the attempt remains
processing/unknown. Reconciliation can recover the provider transaction and try
finalization again. The database transaction rolls back the paid order transition
as well as the payment update when either fails.

The order module still owns order SQL and paid-transition rules. Payments calls
`lockOrderForPaymentAttempt` and `markOrderPaidInTransaction` through the orders
public API, supplying the payment transaction client.

## Retries and uncertain outcomes

Order creation and payment have different idempotency keys. Repeating order
creation with the original input/key replays its stored snapshots. Repeating a
payment submission cannot create a second active attempt.

The payments table enforces unique `(order_id, idempotency_key)` and one active
attempt per order. The payment service also locks the order before claiming an
attempt. A request hash detects using the same payment key with different card
credentials; raw card tokens and nonces are not persisted.

| Payment status | Meaning | Another charge allowed? |
|---|---|---|
| `processing` | Attempt claimed; final result not saved yet. | No |
| `unknown` | Network, provider response or recovery result is uncertain. | No |
| `declined` | Definite rejection, or setup failed before calling sale. | Yes, with a new key on the same payable order |
| `succeeded` | Accepted provider transaction and paid order committed. | No |
| `refund_required` | Provider accepted payment, but the order could not become paid. | No |

**Check payment status** calls the reconciliation endpoint. It finds an existing
transaction by provider ID when available, otherwise searches using the payment
attempt UUID sent as Braintree's `orderId`. It verifies amount, currency,
correlation ID and merchant account before applying a result. It never calls
`transaction.sale`.

An empty search after a timeout is not proof that the charge failed. The attempt
stays unknown and blocked. Unresolved attempts need later checking or manual
review rather than a blind retry. Multiple search matches also remain blocked.
Braintree's time-limited duplicate checking is additional protection, not our
idempotency mechanism.

The frontend keeps the order ID, original order input and retry keys in per-user
`sessionStorage`. TanStack Query owns the fetched order/payment data. Card tokens
and nonces remain in component/mutation memory and are not written to storage.
If an order creation response is lost, **Recover order** resends the original
order request with the same key, even if its cart has already been cleared. If a
payment response is lost, the UI asks for status recovery before another payment.

## Order confirmation

Accepted payments redirect with history replacement to
`/checkout/success/:orderId`. This route requires authentication, reads the owned
order/payment from the backend, and checks both successful payment and a paid
order state before showing confirmation. It works on refresh without the
original checkout component or navigation state. Missing/foreign orders show
an error; unpaid orders show a return-to-checkout state.

The responsive overview includes product thumbnails, purchased options,
quantities and prices, the address snapshot, subtotal, delivery amount and total
paid. A short reference appears prominently; the full UUID is available in a
details disclosure. Thumbnail images use the current catalog and a fallback
when unavailable; all purchase text and amounts remain order snapshots.
Only the matching saved checkout intent is removed after confirmed success.

Pending, declined and refund-review states retain the checkout header and an
order overview while keeping their status-recovery and retry actions.

## Files

| File | Responsibility |
|---|---|
| [payment.routes.js](../backend/modules/payments/payment.routes.js) | Authenticated, rate-limited payment routes with mutation protection. |
| [payment.controller.js](../backend/modules/payments/payment.controller.js) | HTTP input/output and status codes. |
| [payment.validation.js](../backend/modules/payments/payment.validation.js) | UUIDs and exactly one payment credential; reject extra fields. |
| [order-payment.service.js](../backend/modules/payments/order-payment.service.js) | Attempt claiming, provider calls, finalization and reconciliation. |
| [order-payment.repository.js](../backend/modules/payments/order-payment.repository.js) | Payment-attempt SQL. |
| [orders/index.js](../backend/modules/orders/index.js) | Public order helpers used by payment finalization. |
| [012_payments.sql](../backend/migrations/012_payments.sql) | Attempt schema and duplicate-charge constraints. |
| [useOrderPayment.js](../frontend/src/features/checkout/hooks/useOrderPayment.js) | Order/payment requests, Query cache and refresh recovery. |
| [orderPayment.api.js](../frontend/src/features/checkout/api/orderPayment.api.js) | Shared API-client calls, including idempotency headers. |
| [Checkout.jsx](../frontend/src/features/checkout/components/Checkout.jsx) | Checkout composition and confirmation action. |
| [CheckoutPayment.jsx](../frontend/src/features/checkout/components/CheckoutPayment.jsx) | Saved/new-card selection and the card dialog. |
| [AddCardForm.jsx](../frontend/src/features/payments/components/AddCardForm.jsx) | Existing Hosted Fields form, with an unsaved nonce mode. |
| [CheckoutOrder.jsx](../frontend/src/features/checkout/components/CheckoutOrder.jsx) | Order result, payment retry and status recovery UI. |

## API contract

All endpoints require authentication and return `Cache-Control: no-store`. POSTs
also require the allowed Origin, JSON and CSRF cookie/header. The backend obtains
the user from authentication and checks order ownership; missing/foreign orders
both return 404.

```http
POST /api/payments/orders/:orderId
Idempotency-Key: <UUID for this payment attempt>
Content-Type: application/json

{ "paymentMethodToken": "saved-card-token" }
```

For a new card, use `{ "paymentMethodNonce": "single-use-nonce" }` instead. Never
send both, an amount, customer ID or user ID. Processing/unknown outcomes return
202; terminal outcomes return 200 with `{ order, payment }`. The order is the
stored snapshot response. Payment exposes only `id`, `status`, `amountMinor`,
`currency` and `updatedAt`. Validation/ownership/expiry failures use normal HTTP
errors; a definite decline returns a payment status.

`GET /api/payments/orders/:orderId` reads the current snapshot and latest attempt.
`POST /api/payments/orders/:orderId/reconcile` accepts an empty `{}` and checks
Braintree without submitting a new charge. Neither exposes raw provider objects.

## Setup and current limits

Apply migrations with `npm --prefix backend run migrate`. Configure the existing
Braintree sandbox keys and set `BRAINTREE_MERCHANT_ACCOUNT_ID` in the root `.env`
to an active **SEK** merchant account, then restart the backend. The service checks
the account currency before sale; Shoply does not convert SEK to EUR or USD.

The sandbox's SEK merchant account has been verified as active and configured
locally. Creating a currency account through the API was rejected with code
`93621` because the merchant was not OAuth onboarded; the account was subsequently
provided through the Control Panel. New environments still need their own SEK
merchant account configuration.

`paid` currently means Braintree accepted the transaction for settlement. Provider
status is retained separately; it does not mean bank settlement is final. The
portfolio flow does not implement 3D Secure, final-settlement monitoring,
automatic refunds/voids or background reconciliation. Unknown attempts are
reconciled through the status button; refund-required attempts are stored for
manual action. The existing expiry scheduler still releases overdue pending
orders, including those awaiting an uncertain payment; later acceptance is
handled as refund review.

The [backend integration tests](../backend/tests/payments.order.test.js) use real
PostgreSQL with stubbed Braintree calls. They cover duplicate submission,
ownership, declined/unknown results, reconciliation, expiry races, atomic
finalization and HTTP protections. The
[checkout tests](../frontend/tests/checkout.test.jsx) cover request ordering,
saved/unsaved cards, duplicate clicks, retries and refresh recovery. These tests
do not replace an actual sandbox purchase after the SEK account is configured.

Provider references: [sale request](https://developer.paypal.com/braintree/docs/reference/request/transaction/sale/node/),
[transaction search](https://developer.paypal.com/braintree/docs/reference/request/transaction/search/node/),
[duplicate checking](https://developer.paypal.com/braintree/articles/control-panel/transactions/duplicate-checking/),
and [create for currency](https://developer.paypal.com/braintree/docs/reference/request/merchant-account/create-for-currency/node/).
