import { Router } from 'express';
import { requireAuth } from '../auth/index.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './order.controller.js';

const router = Router();

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.post('/', requireAuth, protectMutation, controller.create);
router.get('/', requireAuth, controller.list);
router.get('/:orderId', requireAuth, controller.read);
router.post('/:orderId/cancel', requireAuth, protectMutation, controller.cancel);

export default router;
