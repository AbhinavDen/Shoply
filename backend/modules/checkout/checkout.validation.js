import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

const previewSchema = z.object({
  addressId: z.uuid().transform((value) => value.toLowerCase()),
}).strict();

export function validateCheckoutPreview(body) {
  const result = previewSchema.safeParse(body);
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0] || 'form';
      fields[key] ??= issue.message;
    }
    throw httpError(400, 'Provide a valid delivery address ID and no extra fields.', fields);
  }
  return result.data;
}
