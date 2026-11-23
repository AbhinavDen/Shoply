import { useQuery } from '@tanstack/react-query';
import { fetchOrders } from '../api/orders.api';

export function useOrders(userId, filters) {
  return useQuery({
    queryKey: ['orders', userId, filters],
    queryFn: ({ signal }) => fetchOrders(filters, signal),
    enabled: Boolean(userId), retry: false,
  });
}
