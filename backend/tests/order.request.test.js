import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashOrderRequest } from '../modules/orders/order.request.js';
import { validateCreateOrder } from '../modules/orders/order.validation.js';

const addressId = '12345678-abcd-4abc-8abc-123456789abc';
const idempotencyKey = '87654321-abcd-4abc-8abc-123456789abc';
const input = { addressId, expectedTotalMinor: 34995 };

test('equivalent validated requests produce a stable SHA-256 hash regardless of property order or UUID case', () => {
  const first = validateCreateOrder(input, idempotencyKey);
  const retry = validateCreateOrder({ expectedTotalMinor: 34995, addressId: addressId.toUpperCase() }, idempotencyKey.toUpperCase());
  const hash = hashOrderRequest(first);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hashOrderRequest(first), hash);
  assert.equal(hashOrderRequest(retry), hash);
});

test('changing either the delivery address or expected total changes the request hash', () => {
  const hash = hashOrderRequest(input);
  assert.notEqual(hashOrderRequest({ ...input, addressId: idempotencyKey }), hash);
  assert.notEqual(hashOrderRequest({ ...input, expectedTotalMinor: 34996 }), hash);
  assert.notEqual(hashOrderRequest({ ...input, expectedTotalMinor: 34994 }), hash);
  assert.notEqual(hashOrderRequest({ ...input, expectedTotalMinor: 0 }), hash);
});

test('the idempotency key is separate from the hashed request contents', () => {
  const first = validateCreateOrder(input, idempotencyKey);
  const anotherSubmission = validateCreateOrder(input, addressId);
  assert.equal(hashOrderRequest(first), hashOrderRequest(anotherSubmission));
});
