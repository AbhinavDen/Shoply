import { Router } from 'express';
import { requireAuth, requireRole } from './auth.middleware.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './admin-user.controller.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth, requireRole('admin'));
router.get('/', controller.list);
router.get('/:userId', controller.read);
router.patch('/:userId', protectMutation, controller.update);
router.patch('/:userId/role', protectMutation, controller.role);
router.post('/:userId/revoke-sessions', protectMutation, controller.revoke);
router.delete('/:userId', protectMutation, controller.remove);
export default router;
