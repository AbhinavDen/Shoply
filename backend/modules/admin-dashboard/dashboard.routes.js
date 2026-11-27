import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/index.js';
import { read } from './dashboard.controller.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth, requireRole('admin'));
router.get('/', read);
export default router;
