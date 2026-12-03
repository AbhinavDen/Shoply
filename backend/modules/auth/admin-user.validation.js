import { z } from 'zod';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { httpError } from '../../shared/errors.js';

const name = z.string().trim().min(1).max(100).refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value));
const schemas = {
  filters: z.object({ q: z.string().trim().max(120).default(''), role: z.enum(['all', 'admin', 'customer']).default('all'),
    page: z.coerce.number().int().min(1).max(10000).default(1) }).strict(),
  id: z.string().uuid(),
  profile: z.object({ firstName: name, lastName: name, phoneNumber: z.string().trim().max(40).transform((value, ctx) => {
    const phone = value.startsWith('+') && parsePhoneNumberFromString(value, { extract: false });
    if (!phone || !phone.isValid()) { ctx.addIssue({ code: 'custom', message: 'Enter a valid international phone number.' }); return z.NEVER; }
    return phone.number;
  }) }).strict(),
  role: z.object({ role: z.enum(['admin', 'customer']), expectedRole: z.enum(['admin', 'customer']) }).strict(),
  deletion: z.object({ confirmEmail: z.string().max(254) }).strict(),
  empty: z.object({}).strict(),
};

export function validateAdminUser(kind, input) {
  const result = schemas[kind].safeParse(input);
  if (!result.success) throw httpError(400, 'Please check your details.', Object.fromEntries(
    result.error.issues.map((issue) => [issue.path[0] || 'form', issue.message]),
  ));
  return result.data;
}
