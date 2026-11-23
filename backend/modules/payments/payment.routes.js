import { Router } from 'express';
import { requireAuth } from '../auth/index.js';
import { protectMutation } from '../../shared/csrf.js';
import { createLimiter } from '../../shared/rateLimits.js';
import { createClientToken, createPaymentMethod, readPaymentMethods, deletePaymentMethod } from './payment.controller.js';
import { createOrderPayment, readOrderPaymentStatus, reconcilePayment } from './payment.controller.js';

const router = Router();
const tokenLimiter = createLimiter(20);
const paymentMethodLimiter = createLimiter(20);
const paymentMethodReadLimiter = createLimiter(60);
const orderPaymentLimiter = createLimiter(20);

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/client-token', requireAuth, protectMutation, tokenLimiter, createClientToken);
router.post('/methods', requireAuth, protectMutation, paymentMethodLimiter, createPaymentMethod);
router.get('/methods', requireAuth, paymentMethodReadLimiter, readPaymentMethods);
router.delete('/methods', requireAuth, protectMutation, paymentMethodLimiter, deletePaymentMethod);
router.post('/orders/:orderId', requireAuth, protectMutation, orderPaymentLimiter, createOrderPayment);
router.get('/orders/:orderId', requireAuth, paymentMethodReadLimiter, readOrderPaymentStatus);
router.post('/orders/:orderId/reconcile', requireAuth, protectMutation, orderPaymentLimiter, reconcilePayment);

export default router;
