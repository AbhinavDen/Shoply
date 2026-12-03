import { httpError } from '../../shared/errors.js';
import * as repository from './admin-order.repository.js';
import { readOrderItems } from './order.repository.js';
import { pool } from '../../db/db.js';
import { assertPaymentAllowsShipment } from '../payments/index.js';
import { hasBlockingCancellation } from './cancellation.repository.js';
import { shipmentSummary } from './order-shipment.js';
import { randomUUID } from 'node:crypto';

export function getUserOrderOverview(userId, database = pool) {
  return repository.readUserOrderOverview(userId, database);
}

function summary(order) {
  return {
    id: order.id, status: order.status, currency: order.currency,
    totalMinor: order.total_minor, createdAt: order.created_at, itemCount: order.item_count,
    paymentStatus: order.payment_status,
    customer: { id: order.customer_id, firstName: order.first_name, lastName: order.last_name, email: order.email },
  };
}

export async function listAdminOrders(filters) {
  const result = await repository.listAdminOrders(filters);
  return {
    orders: result.orders.map(summary),
    pagination: { page: filters.page, limit: 20, total: result.total, totalPages: Math.ceil(result.total / 20) },
  };
}

export async function getAdminOrderOverview(period) {
  const [data, recent] = await Promise.all([
    repository.readAdminOrderOverview(period),
    listAdminOrders({ q: '', status: 'all', paymentStatus: 'all', page: 1 }),
  ]);
  return {
    total: data.period_orders, customers: data.customers, readyToShip: data.ready_to_ship,
    awaitingPayment: data.awaiting_payment, shipped: data.shipped, pendingCancellations: data.pending_cancellations,
    refundsSubmittedMinor: Number(data.refunds_submitted),
    daily: data.daily, statuses: data.statuses, recent: recent.orders.slice(0, 5),
  };
}

export async function getAdminOrder(orderId) {
  const order = await repository.findAdminOrder(orderId);
  if (!order) throw httpError(404, 'Order not found.');
  const [items, payments, reversals, corrections] = await Promise.all([
    readOrderItems(orderId), repository.readAdminPaymentHistory(orderId), repository.readAdminReversals(orderId), repository.readShipmentCorrections(orderId),
  ]);
  const paymentSummary = (payment) => ({
    id: payment.id, status: payment.status, amountMinor: payment.amount_minor, currency: payment.currency,
    createdAt: payment.created_at, updatedAt: payment.updated_at,
  });
  return { order: {
    ...summary(order), subtotalMinor: order.subtotal_minor, deliveryMinor: order.delivery_minor,
    deliveryAddress: order.delivery_address, updatedAt: order.updated_at, shipment: shipmentSummary(order, true),
    items: items.map((item) => ({
      id: item.id, name: item.product_name, sku: item.sku, options: item.options,
      quantity: item.quantity, cancelledQuantity: item.cancelled_quantity, unitPriceMinor: item.unit_price_minor,
    })),
    payments: payments.map(paymentSummary),
    reversals: reversals.map((item) => ({ ...paymentSummary(item), action: item.action })),
    shipmentCorrections: corrections.map((item) => ({
      id: item.id, previousCarrier: item.previous_carrier, previousTrackingNumber: item.previous_tracking_number,
      carrier: item.new_carrier, trackingNumber: item.new_tracking_number,
      previousVersion: item.previous_version, version: item.new_version,
      reason: item.reason, changedBy: item.changed_by, adminName: item.admin_name, createdAt: item.created_at,
    })),
  } };
}

export async function correctAdminShipment(orderId, adminId, input) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    let order = await repository.lockOrderForShipment(client, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    const existing = await repository.findShipmentCorrection(client, orderId, input.requestId);
    if (existing) {
      if (existing.changed_by !== adminId || existing.previous_version !== input.expectedVersion
        || existing.new_carrier !== input.carrier || existing.new_tracking_number !== input.trackingNumber || existing.reason !== input.reason) {
        throw httpError(409, 'This correction key was already used for a different request.');
      }
      await client.query('COMMIT');
      return { order: { id: order.id, status: order.status, shipment: shipmentSummary(order, true) }, correctionId: existing.id };
    }
    if (!order.shipped_at || !['shipped', 'delivered'].includes(order.status)) throw httpError(409, 'Only an existing shipment on a shipped or delivered order can be corrected.');
    if (order.shipment_version !== input.expectedVersion) throw httpError(409, 'Another admin changed this shipment. Reload the latest details and review your correction again.');
    if (order.shipping_carrier === input.carrier && order.tracking_number === input.trackingNumber) throw httpError(400, 'Change the carrier or tracking number before saving a correction.');
    const correctionId = randomUUID();
    await repository.insertShipmentCorrection(client, correctionId, order, adminId, input);
    order = await repository.updateOrderShipment(client, orderId, input);
    await client.query('COMMIT');
    return { order: { id: order.id, status: order.status, shipment: shipmentSummary(order, true) }, correctionId };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally { client.release(releaseError); }
}

export async function shipAdminOrder(orderId, adminId, input) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    // Cancellation and payment finalization acquire this same order lock first.
    let order = await repository.lockOrderForShipment(client, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    if (['shipped', 'delivered'].includes(order.status) && order.shipped_at
      && order.shipping_carrier === input.carrier && order.tracking_number === input.trackingNumber) {
      await client.query('COMMIT');
      return { order: { id: order.id, status: order.status, shipment: shipmentSummary(order, true) } };
    }
    if (!['paid', 'confirmed'].includes(order.status)) {
      throw httpError(409, 'Only paid or confirmed orders that have not shipped can be marked as shipped.');
    }
    if (await hasBlockingCancellation(client, orderId)) {
      throw httpError(409, 'This order has a cancellation or payment reversal that prevents shipping.');
    }
    await assertPaymentAllowsShipment(client, order);
    order = await repository.saveOrderShipment(client, orderId, adminId, input);
    await client.query('COMMIT');
    return { order: { id: order.id, status: order.status, shipment: shipmentSummary(order, true) } };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export async function deliverAdminOrder(orderId, adminId) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    let order = await repository.lockOrderForShipment(client, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    // Repeated and concurrent confirmations preserve the original actor and date.
    if (order.status !== 'delivered') {
      if (order.status !== 'shipped' || !order.shipped_at) {
        throw httpError(409, 'Only orders with a recorded shipment can be marked as delivered.');
      }
      order = await repository.saveOrderDelivery(client, orderId, adminId);
    }
    await client.query('COMMIT');
    return { order: { id: order.id, status: order.status, shipment: shipmentSummary(order, true) } };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally { client.release(releaseError); }
}
