import { env } from '../../config/env.js';
import { httpError } from '../../shared/errors.js';
import { getBraintreeGateway } from './braintree.client.js';
import * as repository from './order-payment.repository.js';

const refundAccepted = ['submitted_for_settlement', 'settlement_pending', 'settling', 'settled'];
const refundRejected = ['processor_declined', 'settlement_declined', 'failed', 'gateway_rejected', 'voided'];
const amount = (minor) => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
export const readPaymentForReversal = repository.findPaymentById;

export async function getPaymentForCancellation(client, order) {
  const payment = await repository.activeAttempt(client, order.id);
  if (!payment || payment.status !== 'succeeded' || !payment.provider_transaction_id
    || payment.amount_minor !== order.total_minor || payment.currency !== order.currency) {
    throw httpError(409, 'This order needs payment confirmation before it can be cancelled.');
  }
  return payment;
}

function validateSale(sale, request) {
  const { payment } = request;
  if (!sale || sale.id !== payment.provider_transaction_id || sale.orderId !== payment.id
    || sale.amount !== amount(request.amount_minor) || sale.currencyIsoCode !== request.currency
    || !env.braintree.merchantAccountId || sale.merchantAccountId !== env.braintree.merchantAccountId
    || sale.type !== 'sale') {
    throw httpError(409, 'The payment provider returned a different transaction. Cancellation needs review.');
  }
}

function validateRefund(refund, request) {
  return refund?.type === 'credit' && refund.refundedTransactionId === request.payment.provider_transaction_id
    && refund.orderId === request.id && refund.amount === amount(request.amount_minor)
    && refund.currencyIsoCode === request.currency
    && refund.merchantAccountId === env.braintree.merchantAccountId
    && typeof refund.id === 'string' && Boolean(refund.id);
}

// Read provider state before deciding which reversal is valid. No money is moved here.
export async function planPaymentReversal(request) {
  const sale = await getBraintreeGateway().transaction.find(request.payment.provider_transaction_id);
  validateSale(sale, request);
  if (['authorized', 'submitted_for_settlement'].includes(sale.status)
    || (sale.status === 'settlement_pending' && sale.paymentInstrumentType === 'paypal_account')) {
    return 'void';
  }
  if (['settling', 'settled'].includes(sale.status) && !(sale.refundIds?.length)) return 'refund';
  throw httpError(409, 'This payment cannot be reversed automatically right now. Check its status before retrying.');
}

export async function submitPaymentReversal(request, action) {
  const gateway = getBraintreeGateway();
  const result = action === 'void'
    ? await gateway.transaction.void(request.payment.provider_transaction_id)
    : await gateway.transaction.refund(request.payment.provider_transaction_id, {
      amount: amount(request.amount_minor), orderId: request.id,
    });
  const reversal = result?.transaction;
  if (action === 'void' && result?.success === true) {
    validateSale(reversal, request);
    if (reversal.status === 'voided') return { accepted: true, providerId: reversal.id, providerStatus: 'voided' };
  }
  if (action === 'refund' && result?.success === true && validateRefund(reversal, request) && refundAccepted.includes(reversal.status)) {
    return { accepted: true, providerId: reversal.id, providerStatus: reversal.status };
  }
  if (result?.success === false && (!reversal || (action === 'refund' && validateRefund(reversal, request)
    && refundRejected.includes(reversal.status)))) {
    return { accepted: false, providerId: reversal?.id, providerStatus: reversal?.status || 'rejected' };
  }
  // A malformed or ambiguous response must never authorize another refund.
  return null;
}

// Recovery only reads provider data. Empty search results never authorize re-dispatch.
export async function reconcilePaymentReversal(request) {
  const gateway = getBraintreeGateway();
  const sale = await gateway.transaction.find(request.payment.provider_transaction_id);
  validateSale(sale, request);
  if (request.action === 'void') {
    return sale.status === 'voided' ? { accepted: true, providerId: sale.id, providerStatus: 'voided' } : null;
  }
  const matches = [];
  const stream = gateway.transaction.search((search) => search.orderId().is(request.id));
  for await (const refund of stream) {
    matches.push(refund);
    if (matches.length > 1) return null;
  }
  if (matches.length !== 1 || !validateRefund(matches[0], request)) return null;
  const refund = matches[0];
  if (refundAccepted.includes(refund.status)) return { accepted: true, providerId: refund.id, providerStatus: refund.status };
  if (refundRejected.includes(refund.status)) return { accepted: false, providerId: refund.id, providerStatus: refund.status };
  return null;
}
