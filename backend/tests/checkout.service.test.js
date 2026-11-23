import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../db/db.js';
import { preview } from '../modules/checkout/checkout.controller.js';

const userId = '12345678-abcd-4abc-8abc-123456789abc';
const req = { auth: { user: { id: userId } }, body: { addressId: '87654321-abcd-4abc-8abc-123456789abc' } };
const res = { json() { assert.fail('Invalid checkout must not return a successful preview.'); } };

test('checkout reads the session user’s cart and rejects an empty cart with 400', async (t) => {
  const read = t.mock.method(pool, 'query', async (_sql, params) => {
    assert.deepEqual(params, [userId]);
    return { rows: [] };
  });
  await assert.rejects(preview(req, res), { status: 400, message: 'Your cart is empty.' });
  assert.equal(read.mock.callCount(), 1);
});

test('an available cart and owned address return a preview with free delivery', async (t) => {
  const read = t.mock.method(pool, 'query', async (_sql, params) => {
    if (params.length === 2) {
      assert.deepEqual(params, [userId, req.body.addressId]);
      return { rows: [{ id: req.body.addressId, recipient_name: 'Shopper', phone_number: '+46701234567',
        address_line1: 'Testgatan 1', address_line2: '', postal_code: '11122', city: 'Stockholm', country_code: 'SE' }] };
    }
    assert.deepEqual(params, [userId]);
    return { rows: [{ id: 'item', product_variant_id: 'variant', product_id: 'product',
      name: 'Cup', sku: 'CUP', options: 'Color: White', quantity: 2, price_minor: 12500, currency: 'SEK', active: true, stock: 2 },
      { id: 'second-item', product_variant_id: 'second-variant', product_id: 'second-product',
        name: 'Plate', sku: 'PLATE', options: '', quantity: 1, price_minor: 9995, currency: 'SEK', active: true, stock: 1 }] };
  });
  let result;
  await preview(req, { json(body) { result = body; } });
  assert.deepEqual(result, {
    items: [
      { id: 'item', variantId: 'variant', productId: 'product', name: 'Cup', sku: 'CUP', options: 'Color: White',
        quantity: 2, priceMinor: 12500, currency: 'SEK', lineTotalMinor: 25000, image: null, available: true },
      { id: 'second-item', variantId: 'second-variant', productId: 'second-product', name: 'Plate', sku: 'PLATE', options: '',
        quantity: 1, priceMinor: 9995, currency: 'SEK', lineTotalMinor: 9995, image: null, available: true },
    ],
    deliveryAddress: { id: req.body.addressId, recipientName: 'Shopper', phoneNumber: '+46701234567',
      addressLine1: 'Testgatan 1', addressLine2: '', postalCode: '11122', city: 'Stockholm', countryCode: 'SE' },
    currency: 'SEK', subtotalMinor: 34995, deliveryMinor: 0, totalMinor: 34995,
  });
  assert.equal(read.mock.callCount(), 2);
});

test('checkout rejects a cart containing any unavailable item before reading the address', async (t) => {
  for (const [reason, active, stock] of [
    ['inactive product or variant', false, 5],
    ['out of stock', true, 0],
    ['insufficient quantity', true, 1],
  ]) {
    await t.test(reason, async (t) => {
      const read = t.mock.method(pool, 'query', async (_sql, params) => {
        assert.deepEqual(params, [userId]);
        return { rows: [
          { id: 'available-item', quantity: 1, price_minor: 12500, active: true, stock: 1 },
          { id: 'unavailable-item', name: 'Cup', quantity: 2, price_minor: 12500, active, stock },
          { id: 'another-unavailable-item', name: 'Plate', quantity: 1, price_minor: 10000, active: false, stock: 5 },
        ] };
      });
      await assert.rejects(preview(req, res), {
        status: 409,
        message: 'Some items are no longer available in the requested quantity. Update your cart before continuing.',
        details: { unavailableItems: [{ itemId: 'unavailable-item', name: 'Cup' }, { itemId: 'another-unavailable-item', name: 'Plate' }] },
      });
      assert.equal(read.mock.callCount(), 1);
    });
  }
});

test('checkout rejects missing and foreign addresses with the same 404 response', async (t) => {
  const foreignUserId = '11111111-abcd-4abc-8abc-123456789abc';
  for (const owner of [null, foreignUserId]) {
    await t.test(owner ? 'address belongs to another user' : 'address does not exist', async (t) => {
      const read = t.mock.method(pool, 'query', async (sql, params) => {
        if (params.length === 1) {
          assert.deepEqual(params, [userId]);
          return { rows: [{ id: 'item', quantity: 1, price_minor: 12500, active: true, stock: 2 }] };
        }
        assert.match(sql, /WHERE user_id = \$1 AND id = \$2/);
        assert.deepEqual(params, [userId, req.body.addressId]);
        return { rows: owner === params[0] ? [{ id: req.body.addressId }] : [] };
      });
      await assert.rejects(preview(req, res), { status: 404, message: 'Delivery address not found.' });
      assert.equal(read.mock.callCount(), 2);
    });
  }
});

test('a failed cart read propagates instead of reporting an empty cart', async (t) => {
  const failure = new Error('Database unavailable');
  t.mock.method(pool, 'query', async () => { throw failure; });
  await assert.rejects(preview(req, res), (error) => error === failure);
});
