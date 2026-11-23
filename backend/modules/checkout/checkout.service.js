import { httpError } from '../../shared/errors.js';
import { getCart } from '../cart/index.js';
import { getDeliveryAddress } from '../addresses/index.js';

export async function previewCheckout(userId, { addressId }) {
  const cart = await getCart(userId);
  if (cart.items.length === 0) {
    throw httpError(400, 'Your cart is empty.');
  }
  const unavailableItems = cart.items.filter((item) => !item.available)
    .map((item) => ({ itemId: item.id, name: item.name }));
  if (unavailableItems.length > 0) {
    throw httpError(409, 'Some items are no longer available in the requested quantity. Update your cart before continuing.', undefined, { unavailableItems });
  }

  const deliveryAddress = await getDeliveryAddress(userId, addressId);

  return {
    items: cart.items,
    deliveryAddress,
    currency: cart.currency,
    subtotalMinor: cart.subtotalMinor,
    deliveryMinor: 0,
    totalMinor: cart.subtotalMinor,
  };
}
