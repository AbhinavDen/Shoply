import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

const createOrderSchema = z.object({
  addressId: z.uuid().transform((value) => value.toLowerCase()),
  expectedTotalMinor: z.number().int().nonnegative(),
}).strict();

const idempotencyKeySchema = z.uuid().transform((value) => value.toLowerCase());

export function validateOrderId(value) {
  const result = idempotencyKeySchema.safeParse(value);
  if (!result.success) throw httpError(400, 'Provide a valid order ID.');
  return result.data;
}

export function validateCancelOrder(orderId, body) {
  const id = validateOrderId(orderId);
  if (!z.object({}).strict().safeParse(body).success) {
    throw httpError(400, 'Cancellation requires an empty JSON object.');
  }
  return id;
}

export function validateCreateOrder(body, idempotencyKey) {
  const key = idempotencyKeySchema.safeParse(idempotencyKey);
  if (!key.success) {
    throw httpError(400, 'Provide a valid UUID in the Idempotency-Key header.', {
      idempotencyKey: 'A UUID Idempotency-Key header is required.',
    });
  }
  const result = createOrderSchema.safeParse(body);
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0] || 'form';
      fields[key] ??= issue.message;
    }
    throw httpError(400, 'Provide a valid address ID and expected total in integer minor units, with no extra fields.', fields);
  }
  return { ...result.data, idempotencyKey: key.data };
}

export function validateOrderFilters(query) {
  const result = z.object({
    q: z.string().trim().max(120).default(''),
    period: z.enum(['3', '6', '12', 'all']).default('3'),
    tab: z.enum(['all', 'unsent']).default('all'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  }).strict().safeParse(query);
  if (!result.success) throw httpError(400, 'Provide valid order search, period, tab and page filters.');
  return result.data;
}
