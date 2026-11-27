import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { cancelOrder } from '../api/orders.api';

export function useCancelOrder() {
  const client = useQueryClient();
  const { data: user } = useAuth();
  const refreshOrders = () => client.invalidateQueries({ queryKey: ['orders', user?.id] });
  return useMutation({
    mutationFn: cancelOrder,
    retry: false,
    onSuccess: refreshOrders,
    onError: (error) => { if (error.status === 409) return refreshOrders(); },
  });
}
