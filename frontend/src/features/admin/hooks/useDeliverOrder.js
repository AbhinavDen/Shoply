import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { deliverAdminOrder } from '../api/adminOrders.api';

export function useDeliverOrder() {
  const client = useQueryClient();
  const { data: user } = useAuth();
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['admin', 'orders'] }),
    client.invalidateQueries({ queryKey: ['orders'] }),
    client.invalidateQueries({ queryKey: ['admin', 'dashboard'] }),
  ]);
  return useMutation({
    mutationFn: deliverAdminOrder, retry: false,
    onSuccess: (data) => {
      client.setQueryData(['admin', 'orders', user?.id, 'detail', data.order.id], (previous) => previous
        ? { ...previous, order: { ...previous.order, ...data.order } } : previous);
      return refresh();
    },
    onError: (error) => { if (error.status === 409) return refresh(); },
  });
}
