import express, { Router } from 'express';
import { requireAuth, requireRole } from '../auth/index.js';
import { protectMutation } from '../../shared/csrf.js';
import * as controller from './admin-product.controller.js';

const router = Router();
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(requireAuth, requireRole('admin'));
router.get('/', controller.list);
router.get('/categories', controller.categories);
router.post('/categories', protectMutation, express.json({ limit: '16kb' }), controller.createCategory);
router.get('/:id', controller.details);
router.post('/', protectMutation, express.json({ limit: '512kb' }), controller.create);
router.put('/:id', protectMutation, express.json({ limit: '512kb' }), controller.update);

export default router;
