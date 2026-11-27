import * as repository from './order-payment.repository.js';
import { httpError } from '../../shared/errors.js';

export async function getAdminPaymentOverview(period) {
  const data = await repository.readPaymentOverview(period);
  return { successfulPaymentsMinor: Number(data.gross), needsReview: data.needs_review };
}

// Call while holding the order row lock used when claiming a payment attempt.
export async function hasBlockingPaymentAttempt(client, orderId) {
  return Boolean(await repository.activeAttempt(client, orderId));
}

// The caller holds the order row lock; this only checks saved payment data.
export async function assertPaymentAllowsShipment(client, order) {
  const payment = await repository.activeAttempt(client, order.id);
  if (!payment || payment.status !== 'succeeded' || !payment.provider_transaction_id
    || payment.amount_minor !== order.total_minor || payment.currency !== order.currency) {
    throw httpError(409, 'A successful payment matching the order total is required before shipping.');
  }
}
