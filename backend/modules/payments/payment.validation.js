import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

const paymentMethodSchema = z.object({
  nonce: z.string().min(1).max(1024).regex(/^[^\s\p{Cc}\p{Cf}]+$/u),
}).strict();

export function validatePaymentMethod(body) {
  const result = paymentMethodSchema.safeParse(body);
  if (!result.success) {
    // Never include the nonce or provider details in validation feedback.
    throw httpError(400, 'Send only a nonempty nonce string of at most 1024 characters, without whitespace.');
  }
  return result.data;
}

export function validateRemoval(body) {
  const result = z.object({
    token: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_-]+$/),
  }).strict().safeParse(body);
  if (!result.success) throw httpError(400, 'Send only a valid payment method token.');
  return result.data;
}

export function validateOrderId(value) {
  const result = z.uuid().safeParse(value);
  if (!result.success) throw httpError(400, 'Provide a valid order ID.');
  return result.data.toLowerCase();
}

export function validateOrderPayment(body, key) {
  const parsedKey = z.uuid().safeParse(key);
  const result = z.object({
    paymentMethodToken: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_-]+$/).optional(),
    paymentMethodNonce: z.string().min(1).max(1024).regex(/^[^\s\p{Cc}\p{Cf}]+$/u).optional(),
  }).strict().refine((value) => Boolean(value.paymentMethodToken) !== Boolean(value.paymentMethodNonce)).safeParse(body);
  if (!parsedKey.success || !result.success) {
    throw httpError(400, 'Provide a UUID Idempotency-Key and exactly one saved-card token or single-use nonce.');
  }
  return { ...result.data, idempotencyKey: parsedKey.data.toLowerCase() };
}
