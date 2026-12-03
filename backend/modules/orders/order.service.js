import { getDeliveryAddress } from '../addresses/index.js';
import { clearCart, getCartForCheckout, lockCartForCheckout } from '../cart/index.js';
import { reserveStock, restoreStock, getOrderItemImages } from '../products/index.js';
import { pool } from '../../db/db.js';
import { httpError } from '../../shared/errors.js';
import { queueNotification } from '../../shared/notifications.js';
import * as repository from './order.repository.js';
export const getReviewPurchase = repository.findReviewPurchase;
import { orderReservationMinutes } from './order.constants.js';
import { hasBlockingPaymentAttempt } from '../payments/index.js';
import { findCancellation } from './cancellation.repository.js';
import { cancelPaidOwnedOrder, cancellationSummary } from './paid-cancellation.service.js';
import { shipmentSummary } from './order-shipment.js';

export async function createOrder(userId, input) {
  const { addressId, expectedTotalMinor, idempotencyKey, requestHash } = input;
  const existing = await repository.findOrderByIdempotencyKey(userId, idempotencyKey);
  if (existing) return replayOrder(existing, requestHash);

  const client = await pool.connect();
  const run = client.query.bind(client);
  let releaseError;
  try {
    await run('BEGIN');
    await lockCartForCheckout(client, userId);
    // A competing submission may have committed while this request waited.
    const afterLock = await repository.findOrderByIdempotencyKey(userId, idempotencyKey, run);
    if (afterLock) {
      const result = await replayOrder(afterLock, requestHash, run);
      await run('COMMIT');
      return result;
    }
    const deliveryAddress = await getDeliveryAddress(userId, addressId, { client, lock: true });

    const cart = await getCartForCheckout(client, userId);
    if (cart.items.length === 0) {
      throw httpError(400, 'Your cart is empty.');
    }
    const unavailableItems = cart.items.filter((item) => !item.available)
      .map((item) => ({ itemId: item.id, name: item.name }));
    if (unavailableItems.length > 0) {
      throw httpError(409, 'Some items are no longer available in the requested quantity. Update your cart before continuing.', undefined, { unavailableItems });
    }

    // Delivery is currently free, matching checkout preview.
    const deliveryMinor = 0;
    const totalMinor = cart.subtotalMinor + deliveryMinor;
    if (expectedTotalMinor !== totalMinor) {
      throw httpError(409, 'Your checkout total has changed. Review your checkout before continuing.', undefined, {
        currency: cart.currency, subtotalMinor: cart.subtotalMinor, deliveryMinor, totalMinor,
      });
    }

    const order = await repository.insertOrder(client, userId, {
      currency: cart.currency, subtotalMinor: cart.subtotalMinor, deliveryMinor, totalMinor,
      deliveryAddress, idempotencyKey, requestHash,
      expiresAt: new Date(Date.now() + orderReservationMinutes * 60 * 1000),
    });
    await repository.insertOrderItems(client, order.id, cart.items);
    const result = await replayOrder(order, requestHash, run);
    await reserveStock(client, cart.items);
    await clearCart(client, userId);
    const to = await repository.readOrderEmailRecipient(client, userId);
    await run('COMMIT');
    // Only the request that creates the order sends this, never idempotency replays.
    await queueNotification('order-confirmation-email', {
      to, orderId: order.id, currency: order.currency, totalMinor: order.total_minor,
      items: result.order.items.map((item) => ({
        name: item.name, quantity: item.quantity, unitPriceMinor: item.unitPriceMinor,
      })),
    });
    return result;
  } catch (error) {
    try {
      await run('ROLLBACK');
    } catch (rollbackError) {
      // Discard a connection whose transaction could not be rolled back.
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export async function listOrders(userId, filters) {
  const result = await repository.listOrders(userId, filters);
  const variantIds = result.orders.flatMap((order) => order.items.map((item) => item.product_variant_id)).filter(Boolean);
  const images = await getOrderItemImages(variantIds);
  const byVariant = new Map(images.map((item) => [item.variantId, item.image]));
  return {
    orders: result.orders.map((order) => ({
      id: order.id, status: order.status, currency: order.currency,
      subtotalMinor: order.subtotal_minor, deliveryMinor: order.delivery_minor, totalMinor: order.total_minor,
      deliveryAddress: order.delivery_address, createdAt: order.created_at, expiresAt: order.expires_at,
      shipment: shipmentSummary(order),
      items: order.items.map((item) => ({
        id: item.id, productId: item.product_id, name: item.product_name, sku: item.sku, options: item.options,
        quantity: item.quantity, unitPriceMinor: item.unit_price_minor,
        image: byVariant.get(item.product_variant_id) || null,
      })),
    })),
    pagination: { page: filters.page, limit: 20, total: result.total, totalPages: Math.ceil(result.total / 20) },
  };
}

// Internal service: a customer-facing route must check ownership before calling.
export async function cancelOrderAndRelease(orderId, reason) {
  if (typeof reason !== 'string' || !reason.trim()) {
    throw httpError(400, 'A cancellation reason is required.');
  }
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    const cancelled = await cancelInTransaction(client, orderId, reason.trim());
    await client.query('COMMIT');
    return { cancelled };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

async function cancelInTransaction(client, orderId, reason) {
  const cancelled = await repository.cancelPendingOrder(client, orderId, reason);
  if (!cancelled) return false;
  const items = await repository.readOrderItems(orderId, client.query.bind(client));
  // Restore only un-cancelled purchased quantities, using the existing lock order.
  await restoreStock(client, items
    .filter((item) => item.quantity > item.cancelled_quantity)
    .map((item) => ({ variantId: item.product_variant_id, quantity: item.quantity - item.cancelled_quantity })));
  await repository.markOrderItemsCancelled(client, orderId);
  return true;
}

export async function cancelOwnedOrder(userId, orderId) {
  const order = await repository.findOwnedOrder(userId, orderId);
  if (!order) throw httpError(404, 'Order not found.');
  if (['paid', 'confirmed'].includes(order.status) || await findCancellation(orderId)) {
    return cancelPaidOwnedOrder(userId, orderId);
  }
  return cancelUnpaidOwnedOrder(userId, orderId);
}

async function cancelUnpaidOwnedOrder(userId, orderId) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    const order = await repository.lockOwnedOrderForCancellation(client, userId, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    if (order.status !== 'cancelled') {
      if (order.status !== 'pending_payment') {
        throw httpError(409, 'Only unpaid orders can be cancelled.');
      }
      if (await hasBlockingPaymentAttempt(client, orderId)) {
        throw httpError(409, 'Payment is processing or needs confirmation. Check payment status before cancelling.');
      }
      await cancelInTransaction(client, orderId, 'customer_requested');
    }
    await client.query('COMMIT');
    return { order: { id: orderId, status: 'cancelled' }, message: 'Your order has been cancelled.' };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

// Internal service: call only after verifying the provider's successful payment.
export async function markOrderPaid(orderId) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    const result = await markOrderPaidInTransaction(client, orderId);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

// Payment finalization uses its own transaction to update both modules atomically.
export async function markOrderPaidInTransaction(client, orderId) {
  const order = await repository.lockOrderForPayment(client, orderId);
  if (!order) throw httpError(404, 'Order not found.');
  const updated = await repository.markPendingOrderPaid(client, orderId);
  const alreadyPaid = ['paid', 'confirmed', 'shipped', 'delivered'].includes(order.status);
  const refundRequired = !updated && !alreadyPaid;
  if (refundRequired) console.error('Payment requires refund review:', { orderId, status: order.status });
  return { paid: Boolean(updated) || alreadyPaid, alreadyPaid, refundRequired };
}

export async function getOwnedOrder(userId, orderId) {
  const order = await repository.findOwnedOrder(userId, orderId);
  if (!order) throw httpError(404, 'Order not found.');
  const result = await replayOrder(order, order.request_hash);
  const cancellation = await findCancellation(orderId);
  if (cancellation) result.cancellation = cancellationSummary(cancellation);
  return result;
}

export async function lockOrderForPaymentAttempt(client, userId, orderId) {
  const order = await repository.lockOwnedOrderForPayment(client, userId, orderId);
  if (!order) throw httpError(404, 'Order not found.');
  return order;
}

export async function expirePendingOrders() {
  const orders = await repository.findExpiredPendingOrders();
  let cancelled = 0;
  let failed = 0;
  for (const order of orders) {
    try {
      const result = await cancelOrderAndRelease(order.id, 'expired');
      if (result.cancelled) cancelled += 1;
    } catch (error) {
      failed += 1;
      console.error('Order expiry failed:', { orderId: order.id, error: error.code || error.status || error.name });
    }
  }
  return { checked: orders.length, cancelled, failed };
}

async function replayOrder(existing, requestHash, run) {
  if (existing.request_hash !== requestHash) {
    throw httpError(409, 'This idempotency key was already used for a different request.');
  }
  const items = await repository.readOrderItems(existing.id, run);
  return { order: {
    id: existing.id, status: existing.status, currency: existing.currency,
    subtotalMinor: existing.subtotal_minor, deliveryMinor: existing.delivery_minor,
    totalMinor: existing.total_minor, deliveryAddress: existing.delivery_address,
    expiresAt: existing.expires_at, createdAt: existing.created_at, updatedAt: existing.updated_at,
    shipment: shipmentSummary(existing),
    items: items.map((item) => ({
      id: item.id, variantId: item.product_variant_id, name: item.product_name,
      sku: item.sku, options: item.options, quantity: item.quantity,
      cancelledQuantity: item.cancelled_quantity, unitPriceMinor: item.unit_price_minor,
    })),
  } };
}
