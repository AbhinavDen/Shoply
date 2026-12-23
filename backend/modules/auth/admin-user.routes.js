import { Router } from 'express';
import { requireAuth, requireRole } from './auth.middleware.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './admin-user.controller.js';
import { isDemoAccount } from './demo-accounts.js';
import { env } from '../../config/env.js';
import { httpError } from '../../shared/errors.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth, requireRole('admin'));
router.use('/:userId', (req, _res, next) => {
  if (env.publicDemo && req.method !== 'GET' && req.method !== 'HEAD'
    && isDemoAccount(req.params.userId.toLowerCase())) {
    return next(httpError(403, 'The shared demo accounts are managed by Shoply.'));
  }
  next();
});
router.get('/', controller.list);
router.get('/:userId', controller.read);
router.patch('/:userId', protectMutation, controller.update);
router.patch('/:userId/role', protectMutation, controller.role);
router.post('/:userId/revoke-sessions', protectMutation, controller.revoke);
router.delete('/:userId', protectMutation, controller.remove);
export default router;
