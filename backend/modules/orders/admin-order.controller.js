import { validateOrderId } from './order.validation.js';
import { validateAdminOrderFilters, validateShipment, validateShipmentCorrection, validateDelivery } from './admin-order.validation.js';
import * as service from './admin-order.service.js';

export async function list(req, res) {
  res.json(await service.listAdminOrders(validateAdminOrderFilters(req.query)));
}

export async function read(req, res) {
  res.json(await service.getAdminOrder(validateOrderId(req.params.orderId)));
}

export async function ship(req, res) {
  const orderId = validateOrderId(req.params.orderId);
  const input = validateShipment(req.body);
  res.json(await service.shipAdminOrder(orderId, req.auth.user.id, input));
}

export async function correctShipment(req, res) {
  const orderId = validateOrderId(req.params.orderId);
  const input = validateShipmentCorrection(req.body, req.get('Idempotency-Key'));
  res.json(await service.correctAdminShipment(orderId, req.auth.user.id, input));
}

export async function deliver(req, res) {
  const orderId = validateOrderId(req.params.orderId);
  validateDelivery(req.body);
  res.json(await service.deliverAdminOrder(orderId, req.auth.user.id));
}
