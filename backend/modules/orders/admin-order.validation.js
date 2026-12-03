import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

const filtersSchema = z.object({
  q: z.string().trim().max(120).default(''),
  status: z.enum(['all', 'pending_payment', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled', 'expired']).default('all'),
  paymentStatus: z.enum(['all', 'not_recorded', 'processing', 'succeeded', 'declined', 'unknown', 'refund_required', 'refunded', 'voided']).default('all'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
}).strict();

export function validateAdminOrderFilters(query) {
  const result = filtersSchema.safeParse(query);
  if (!result.success) throw httpError(400, 'Provide valid order search, order status, payment status and page filters.');
  return result.data;
}

const shipmentSchema = z.object({
  carrier: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  trackingNumber: z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/),
}).strict();

export function validateShipment(body) {
  const result = shipmentSchema.safeParse(body);
  if (!result.success) {
    const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path[0] || 'form', issue.message]));
    throw httpError(400, 'Enter a carrier (up to 100 characters) and a tracking number (up to 120 characters, using letters, numbers, spaces, dots, underscores, slashes or hyphens).', fields);
  }
  return result.data;
}

export function validateDelivery(body) {
  if (!z.object({}).strict().safeParse(body).success) {
    throw httpError(400, 'Delivery confirmation requires an empty JSON object.');
  }
}

export function validateShipmentCorrection(body, requestId) {
  const schema = shipmentSchema.extend({
    reason: z.string().trim().min(1).max(500),
    expectedVersion: z.number().int().min(1).max(2147483646),
  }).strict();
  const result = schema.safeParse(body);
  const key = z.uuid().safeParse(requestId);
  if (!result.success || !key.success) throw httpError(400, 'Provide valid shipment details, a reason (up to 500 characters), the shipment version and a UUID Idempotency-Key.');
  return { ...result.data, requestId: key.data.toLowerCase() };
}
