import { z } from 'zod';
import { httpError } from '../../shared/errors.js';
import { getDashboard } from './dashboard.service.js';

export async function read(req, res) {
  const result = z.object({ days: z.enum(['7', '30', '90']).default('30') }).strict().safeParse(req.query);
  if (!result.success) throw httpError(400, 'Choose a dashboard period of 7, 30 or 90 days.');
  res.json(await getDashboard(Number(result.data.days)));
}
