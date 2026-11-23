import { apiClient } from '../../../lib/apiClient';

export function createOrder(input, key) {
  return apiClient('/orders', { method: 'POST', body: input, headers: { 'Idempotency-Key': key } });
}

export function payOrder(orderId, payment, key) {
  return apiClient(`/payments/orders/${orderId}`, {
    method: 'POST', body: payment, headers: { 'Idempotency-Key': key },
  });
}

export function fetchOrderPayment(orderId, signal) {
  return apiClient(`/payments/orders/${orderId}`, { signal });
}

export function reconcilePayment(orderId) {
  return apiClient(`/payments/orders/${orderId}/reconcile`, { method: 'POST', body: {} });
}
