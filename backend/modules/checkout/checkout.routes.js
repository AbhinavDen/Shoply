import { Router } from 'express';
import { requireAuth } from '../auth/index.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './checkout.controller.js';

const router = Router();

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.post('/preview', requireAuth, protectMutation, controller.preview);

export default router;
