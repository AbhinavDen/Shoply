import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/index.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './admin-order.controller.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth, requireRole('admin'));
router.get('/', controller.list);
router.get('/:orderId', controller.read);
router.post('/:orderId/ship', protectMutation, controller.ship);
router.post('/:orderId/deliver', protectMutation, controller.deliver);
router.patch('/:orderId/shipment', protectMutation, controller.correctShipment);
export default router;
