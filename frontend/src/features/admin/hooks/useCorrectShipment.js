import { useMutation, useQueryClient } from '@tanstack/react-query';
import { correctAdminShipment } from '../api/adminOrders.api';

export function useCorrectShipment() {
  const client = useQueryClient();
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['admin', 'orders'] }),
    client.invalidateQueries({ queryKey: ['orders'] }),
    client.invalidateQueries({ queryKey: ['admin', 'dashboard'] }),
  ]);
  const mutation = useMutation({ mutationFn: correctAdminShipment, retry: false, onSuccess: refresh });
  return { ...mutation, refresh };
}
