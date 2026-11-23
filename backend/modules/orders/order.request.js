import { createHash } from 'node:crypto';

// Use validated input and a fixed field order so equivalent requests hash alike.
export function hashOrderRequest({ addressId, expectedTotalMinor }) {
  const request = JSON.stringify({ addressId, expectedTotalMinor });
  return createHash('sha256').update(request, 'utf8').digest('hex');
}
