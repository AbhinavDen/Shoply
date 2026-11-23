import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCheckoutPreview } from '../modules/checkout/checkout.validation.js';
import { preview } from '../modules/checkout/checkout.controller.js';

const addressId = '12345678-abcd-4abc-8abc-123456789abc';

test('checkout preview accepts a UUID and normalizes its case', () => {
  assert.deepEqual(validateCheckoutPreview({ addressId: addressId.toUpperCase() }), { addressId });
});

test('checkout preview rejects missing IDs, malformed IDs and invalid body shapes', () => {
  for (const body of [undefined, null, [], addressId, {}, { addressId: null }, { addressId: 123 },
    { addressId: '' }, { addressId: 'not-a-uuid' }, { addressId: ` ${addressId}` }]) {
    assert.throws(() => validateCheckoutPreview(body), (error) => {
      assert.equal(error.status, 400);
      assert.ok(error.fields.addressId || error.fields.form);
      return true;
    });
  }
});

test('checkout preview rejects extra fields including client-supplied ownership and totals', () => {
  for (const field of ['userId', 'cartId', 'subtotalMinor', 'totalMinor', 'unexpected']) {
    assert.throws(() => validateCheckoutPreview({ addressId, [field]: 'untrusted' }), (error) => {
      assert.equal(error.status, 400);
      assert.ok(error.fields.form);
      return true;
    });
  }
});

test('controller rejects invalid input before reading the cart', async () => {
  const req = { auth: { user: { id: 'session-user' } }, body: { addressId: 'invalid' } };
  const res = { json() { assert.fail('The scaffold must not return a successful preview.'); } };
  await assert.rejects(preview(req, res), { status: 400 });
});
