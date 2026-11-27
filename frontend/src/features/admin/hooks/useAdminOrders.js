import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { fetchAdminOrder, fetchAdminOrders } from '../api/adminOrders.api';

export function useAdminOrders(filters) {
  const { data: user } = useAuth();
  return useQuery({
    queryKey: ['admin', 'orders', user?.id, filters],
    queryFn: ({ signal }) => fetchAdminOrders(filters, signal),
    enabled: user?.role === 'admin', retry: false,
  });
}

export function useAdminOrder(orderId) {
  const { data: user } = useAuth();
  return useQuery({
    queryKey: ['admin', 'orders', user?.id, 'detail', orderId],
    queryFn: ({ signal }) => fetchAdminOrder(orderId, signal),
    enabled: user?.role === 'admin', retry: false,
  });
}
