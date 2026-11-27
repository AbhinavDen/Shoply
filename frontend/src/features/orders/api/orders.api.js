import { apiClient } from '../../../lib/apiClient';

export function fetchOrders(filters, signal) {
  return apiClient(`/orders?${new URLSearchParams(filters)}`, { signal });
}

export function fetchOrder(orderId, signal) {
  return apiClient(`/orders/${orderId}`, { signal });
}

export function cancelOrder(orderId) {
  return apiClient(`/orders/${orderId}/cancel`, { method: 'POST', body: {} });
}
