import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw httpError(400, 'Check your review details and try again.',
    Object.fromEntries(result.error.issues.map((issue) => [issue.path[0] || 'form', issue.message])));
  return result.data;
}
export const reviewId = (id) => parse(z.uuid(), id);
export const reviewInput = (body) => parse(z.object({
  rating: z.number().int().min(1).max(5), title: z.string().trim().max(120).default(''),
  body: z.string().trim().min(10).max(3000),
}).strict(), body);
export const reviewFilters = (input) => parse(z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
}).strict(), input);
export const moderationInput = (input) => parse(z.object({ hidden: z.boolean(), reason: z.string().trim().min(1).max(500) }).strict(), input);
