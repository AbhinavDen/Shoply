import { apiClient } from '../../../lib/apiClient';

export function fetchAdminOrders(filters, signal) {
  return apiClient(`/admin/orders?${new URLSearchParams(filters)}`, { signal });
}

export function fetchAdminOrder(orderId, signal) {
  return apiClient(`/admin/orders/${encodeURIComponent(orderId)}`, { signal });
}

export function shipAdminOrder({ orderId, shipment }) {
  return apiClient(`/admin/orders/${encodeURIComponent(orderId)}/ship`, { method: 'POST', body: shipment });
}

export function correctAdminShipment({ orderId, input, requestId }) {
  return apiClient(`/admin/orders/${encodeURIComponent(orderId)}/shipment`, {
    method: 'PATCH', body: input, headers: { 'Idempotency-Key': requestId },
  });
}
