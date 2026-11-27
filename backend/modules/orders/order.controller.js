import { validateCreateOrder } from './order.validation.js';
import { validateOrderFilters } from './order.validation.js';
import { validateCancelOrder, validateOrderId } from './order.validation.js';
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

export async function read(req, res) {
  res.json(await service.getOwnedOrder(req.auth.user.id, validateOrderId(req.params.orderId)));
}

export async function cancel(req, res) {
  const orderId = validateCancelOrder(req.params.orderId, req.body);
  const result = await service.cancelOwnedOrder(req.auth.user.id, orderId);
  const status = result.cancellation?.status;
  res.status(status === 'failed' ? 409 : status && status !== 'completed' ? 202 : 200).json(result);
}
