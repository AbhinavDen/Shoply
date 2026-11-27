import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { shipAdminOrder } from '../api/adminOrders.api';

export function useShipOrder() {
  const client = useQueryClient();
  const { data: user } = useAuth();
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['admin', 'orders', user?.id] }),
    client.invalidateQueries({ queryKey: ['orders'] }),
    client.invalidateQueries({ queryKey: ['admin', 'dashboard'] }),
  ]);
  return useMutation({
    mutationFn: shipAdminOrder, retry: false,
    onSuccess: (data) => {
      client.setQueryData(['admin', 'orders', user?.id, 'detail', data.order.id], (previous) => previous
        ? { ...previous, order: { ...previous.order, ...data.order } } : previous);
      return refresh();
    },
    onError: (error) => { if (error.status === 409) return refresh(); },
  });
}
