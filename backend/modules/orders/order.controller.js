import { validateCreateOrder } from './order.validation.js';
import { validateOrderFilters } from './order.validation.js';
import { hashOrderRequest } from './order.request.js';
import * as service from './order.service.js';

export async function create(req, res) {
  const input = validateCreateOrder(req.body, req.get('Idempotency-Key'));
  const requestHash = hashOrderRequest(input);
  res.json(await service.createOrder(req.auth.user.id, { ...input, requestHash }));
}

export async function list(req, res) {
  res.json(await service.listOrders(req.auth.user.id, validateOrderFilters(req.query)));
}
