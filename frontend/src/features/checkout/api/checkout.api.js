import { apiClient } from '../../../lib/apiClient';

export function previewCheckout(addressId, signal) {
  return apiClient('/checkout/preview', { method: 'POST', body: { addressId }, signal });
}
