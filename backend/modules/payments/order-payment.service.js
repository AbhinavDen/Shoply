import { createHash } from 'node:crypto';
import { pool } from '../../db/db.js';
import { env } from '../../config/env.js';
import { httpError } from '../../shared/errors.js';
import { getOwnedOrder, lockOrderForPaymentAttempt, markOrderPaidInTransaction } from '../orders/index.js';
import { getOrderItemImages } from '../products/index.js';
import { getBraintreeGateway } from './braintree.client.js';
import { listPaymentMethods } from './payment.service.js';
import * as repository from './order-payment.repository.js';

const acceptedStatuses = ['submitted_for_settlement', 'settlement_pending', 'settling', 'settled'];
const declinedStatuses = ['processor_declined', 'gateway_rejected', 'failed', 'voided', 'authorization_expired'];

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
  } finally {
    client.release(releaseError);
  }
}

function summarize(payment) {
  return payment ? { id: payment.id, status: payment.status, amountMinor: payment.amount_minor,
    currency: payment.currency, updatedAt: payment.updated_at } : null;
}

export async function readOrderPayment(userId, orderId) {
  const { order } = await getOwnedOrder(userId, orderId);
  // Images are current catalog presentation; purchased names/prices stay snapshots.
  const images = await getOrderItemImages(order.items.map((item) => item.variantId).filter(Boolean));
  const byVariant = new Map(images.map((item) => [item.variantId, item.image]));
  order.items = order.items.map((item) => ({ ...item, image: byVariant.get(item.variantId) || null }));
  return { order, payment: summarize(await repository.latestAttempt(orderId)) };
}

function amountString(minor) {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

async function recordOutcome(userId, attempt, status, providerTransaction, failureCode) {
  await transaction(async (client) => {
    await lockOrderForPaymentAttempt(client, userId, attempt.order_id);
    const current = await repository.findAttempt(attempt.order_id, attempt.idempotency_key, client);
    if (!['processing', 'unknown'].includes(current.status)) return;
    if (status === 'succeeded') {
      const result = await markOrderPaidInTransaction(client, attempt.order_id);
      if (result.refundRequired) status = 'refund_required';
    }
    await repository.updateAttempt(client, current.id, status, providerTransaction, failureCode);
  });
  return readOrderPayment(userId, attempt.order_id);
}

async function processTransaction(userId, attempt, providerTransaction) {
  if (!providerTransaction || typeof providerTransaction.id !== 'string'
    || providerTransaction.orderId !== attempt.id
    || providerTransaction.amount !== amountString(attempt.amount_minor)
    || providerTransaction.currencyIsoCode !== attempt.currency
    || providerTransaction.merchantAccountId !== env.braintree.merchantAccountId) {
    return recordOutcome(userId, attempt, 'unknown', null, 'unconfirmed_result');
  }
  if (acceptedStatuses.includes(providerTransaction.status)) {
    return recordOutcome(userId, attempt, 'succeeded', providerTransaction);
  }
  // A duplicate rejection may mean another provider transaction was accepted.
  if (declinedStatuses.includes(providerTransaction.status) && providerTransaction.gatewayRejectionReason !== 'duplicate') {
    return recordOutcome(userId, attempt, 'declined', providerTransaction, 'payment_declined');
  }
  return recordOutcome(userId, attempt, 'unknown', providerTransaction, 'provider_pending');
}

export async function payForOrder(userId, orderId, input) {
  const { idempotencyKey, paymentMethodToken, paymentMethodNonce } = input;
  const hash = createHash('sha256').update(JSON.stringify({ paymentMethodToken, paymentMethodNonce })).digest('hex');
  const claim = await transaction(async (client) => {
    const order = await lockOrderForPaymentAttempt(client, userId, orderId);
    const existing = await repository.findAttempt(orderId, idempotencyKey, client);
    if (existing) {
      if (existing.request_hash !== hash) throw httpError(409, 'This payment key was already used for different payment details.');
      return { created: false };
    }
    if (await repository.activeAttempt(client, orderId)) return { created: false };
    if (order.status !== 'pending_payment' || !order.unexpired) throw httpError(409, 'This order is no longer available for payment.');
    if (order.total_minor <= 0) throw httpError(409, 'Card payment requires an order total greater than zero.');
    return { created: true, attempt: await repository.insertAttempt(client, order, idempotencyKey, hash) };
  });
  if (!claim.created) return readOrderPayment(userId, orderId);
  const { attempt } = claim;
  let gateway;
  try {
    gateway = getBraintreeGateway();
    if (!env.braintree.merchantAccountId) throw new Error('Missing SEK merchant account.');
    const account = await gateway.merchantAccount.find(env.braintree.merchantAccountId);
    if (account.currencyIsoCode !== 'SEK') throw new Error('Wrong merchant currency.');
    if (paymentMethodToken) {
      const cards = await listPaymentMethods(userId);
      const card = cards.find((item) => item.token === paymentMethodToken);
      const now = new Date();
      if (!card || Number(card.expirationYear) < now.getUTCFullYear()
        || (Number(card.expirationYear) === now.getUTCFullYear() && Number(card.expirationMonth) < now.getUTCMonth() + 1)) {
        await recordOutcome(userId, attempt, 'declined', null, 'invalid_payment_method');
        throw httpError(422, 'Choose an available payment method belonging to your account.');
      }
    }
  } catch (error) {
    await recordOutcome(userId, attempt, 'declined', null, 'payment_setup_unavailable');
    if (error.status === 422) throw error;
    throw httpError(503, 'Sandbox payment setup is unavailable. Check the SEK merchant account configuration.');
  }

  // No database transaction or row lock is held during the provider request.
  let result;
  try {
    result = await gateway.transaction.sale({
      amount: amountString(attempt.amount_minor), orderId: attempt.id,
      merchantAccountId: env.braintree.merchantAccountId,
      ...(paymentMethodToken ? { paymentMethodToken } : { paymentMethodNonce }),
      options: { submitForSettlement: true, storeInVaultOnSuccess: false },
    });
  } catch {
    return recordOutcome(userId, attempt, 'unknown', null, 'provider_unreachable');
  }
  if (result?.transaction) return processTransaction(userId, attempt, result.transaction);
  if (result?.success === false) return recordOutcome(userId, attempt, 'declined', null, 'payment_declined');
  return recordOutcome(userId, attempt, 'unknown', null, 'unconfirmed_result');
}

export async function reconcileOrderPayment(userId, orderId) {
  await getOwnedOrder(userId, orderId);
  const attempt = await repository.latestAttempt(orderId);
  if (!attempt || !['processing', 'unknown'].includes(attempt.status)) return readOrderPayment(userId, orderId);
  try {
    const gateway = getBraintreeGateway();
    if (attempt.provider_transaction_id) {
      return await processTransaction(userId, attempt, await gateway.transaction.find(attempt.provider_transaction_id));
    }
    const matches = [];
    const stream = gateway.transaction.search((search) => search.orderId().is(attempt.id));
    for await (const item of stream) {
      matches.push(item);
      if (matches.length > 1) break;
    }
    if (matches.length === 1) return await processTransaction(userId, attempt, matches[0]);
    // An empty search is not proof a timed-out sale failed. Never submit again.
    return await recordOutcome(userId, attempt, 'unknown', null, matches.length ? 'multiple_provider_matches' : 'awaiting_provider_confirmation');
  } catch {
    throw httpError(503, 'Payment confirmation is temporarily unavailable. Check status again; do not submit another payment.');
  }
}
