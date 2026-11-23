import { apiClient } from '../../../lib/apiClient';

export function fetchOrders(filters, signal) {
  return apiClient(`/orders?${new URLSearchParams(filters)}`, { signal });
}
