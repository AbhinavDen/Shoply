import { pool } from '../../db/db.js';
import { httpError } from '../../shared/errors.js';
import { restoreStock } from '../products/index.js';
import { getPaymentForCancellation, readPaymentForReversal, planPaymentReversal,
  submitPaymentReversal, reconcilePaymentReversal } from '../payments/index.js';
import * as orders from './order.repository.js';
import * as repository from './cancellation.repository.js';

async function transaction(work) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally { client.release(releaseError); }
}

export function cancellationSummary(request) {
  if (!request) return null;
  return { id: request.id, status: request.status, action: request.action,
    amountMinor: request.amount_minor, currency: request.currency,
    providerStatus: request.provider_status };
}

async function claim(userId, orderId) {
  return transaction(async (client) => {
    const order = await orders.lockOwnedOrderForCancellation(client, userId, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    const existing = await repository.findCancellation(orderId, client);
    if (order.status === 'cancelled' && existing?.status === 'completed') return existing;
    if (!['paid', 'confirmed'].includes(order.status)) {
      throw httpError(409, 'Only orders that have not shipped can be cancelled.');
    }
    if (existing && existing.status !== 'failed') return existing;
    const payment = await getPaymentForCancellation(client, order);
    return repository.createCancellation(client, order, payment);
  });
}

async function finalize(userId, orderId) {
  return transaction(async (client) => {
    const order = await orders.lockOwnedOrderForCancellation(client, userId, orderId);
    if (!order) throw httpError(404, 'Order not found.');
    const request = await repository.findCancellation(orderId, client);
    if (request.status === 'completed') return;
    if (request.status !== 'accepted') return;
    if (!['paid', 'confirmed'].includes(order.status)) {
      throw httpError(409, 'The payment was reversed but the order needs cancellation review.');
    }
    const items = await orders.readOrderItems(orderId, client.query.bind(client));
    await restoreStock(client, items.filter((item) => item.quantity > item.cancelled_quantity)
      .map((item) => ({ variantId: item.product_variant_id, quantity: item.quantity - item.cancelled_quantity })));
    await repository.cancelPaidOrder(client, orderId);
    await orders.markOrderItemsCancelled(client, orderId);
    await repository.completeCancellation(client, orderId);
  });
}

export async function cancelPaidOwnedOrder(userId, orderId) {
  let request = await claim(userId, orderId);
  if (request.status !== 'completed' && request.status !== 'accepted') {
    const context = { ...request, payment: await readPaymentForReversal(request.payment_id) };
    let outcome;
    if (request.status === 'requested') {
      let action;
      try { action = await planPaymentReversal(context); }
      catch (error) {
        if (error.status) throw error;
        throw httpError(503, 'Payment status is unavailable. No reversal was submitted; try again later.');
      }
      if (await repository.claimDispatch(request.id, action)) {
        // No SQL transaction/row lock is held while contacting the provider.
        try { outcome = await submitPaymentReversal(context, action); }
        catch { console.error('Payment reversal outcome is uncertain.'); }
      }
    } else if (request.status === 'unknown') {
      try { outcome = await reconcilePaymentReversal(context); }
      catch { console.error('Payment reversal status is unavailable.'); }
    }
    if (outcome) await repository.recordOutcome(request.id, outcome);
    request = await repository.findCancellation(orderId);
  }
  if (request.status === 'accepted') await finalize(userId, orderId);
  request = await repository.findCancellation(orderId);
  const completed = request.status === 'completed';
  const failed = request.status === 'failed';
  return {
    order: { id: orderId, status: completed ? 'cancelled' : (await orders.findOwnedOrder(userId, orderId)).status },
    cancellation: cancellationSummary(request),
    message: completed ? 'Your order has been cancelled.' : failed
      ? 'The provider declined the payment reversal. The order remains active; you may retry cancellation.'
      : 'Cancellation is awaiting payment confirmation. Check status again; do not request a separate refund.',
  };
}
