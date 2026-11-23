import { useQuery } from '@tanstack/react-query';
import { previewCheckout } from '../api/checkout.api';

export function useCheckoutAvailability(userId, addressId, cart) {
  return useQuery({
    queryKey: ['checkout-preview', userId, addressId, cart.dataUpdatedAt],
    queryFn: ({ signal }) => previewCheckout(addressId, signal),
    enabled: Boolean(addressId) && cart.isSuccess && !cart.isFetching && cart.data.items.length > 0,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
