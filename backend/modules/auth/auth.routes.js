import { Router } from "express";
import * as controller from "./auth.controller.js";
import { requireAuth } from "./auth.middleware.js";
import { issueCsrf, protectMutation } from "../../shared/csrf.js";
import { env } from '../../config/env.js';
import { httpError } from '../../shared/errors.js';
import {
  loginLimiter,
  registrationLimiter,
  csrfLimiter,
  passwordResetLimiter,
  passwordResetSubmitLimiter,
  passwordChangeLimiter,
  verificationSendLimiter,
  verificationConfirmLimiter,
} from "../../shared/rateLimits.js";

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
// Visitors share these accounts. Only individual sign-in and sign-out is available.
const allowedDemoWrites = new Set(['/demo', '/login', '/logout']);
router.use((req, _res, next) => {
  if (!env.publicDemo || req.method === 'GET' || req.method === 'HEAD'
    || (req.method === 'POST' && allowedDemoWrites.has(req.path))) return next();
  next(httpError(403, 'Account settings are managed by Shoply in the public demo.'));
});
router.get('/demo', (_req, res) => res.json({ enabled: env.publicDemo }));
router.post('/demo', protectMutation, loginLimiter, controller.loginDemo);
router.get("/csrf", csrfLimiter, issueCsrf);
router.post(
  "/register",
  protectMutation,
  registrationLimiter,
  controller.register,
);
router.post("/login", protectMutation, loginLimiter, controller.login);
router.post('/forgot-password', protectMutation, passwordResetLimiter, controller.forgotPassword);
router.post('/reset-password', protectMutation, passwordResetSubmitLimiter, controller.resetPassword);
router.post('/change-password', protectMutation, requireAuth, passwordChangeLimiter, controller.changePassword);
router.post('/resend-verification', protectMutation, requireAuth, verificationSendLimiter, controller.resendVerification);
router.post('/verify-email', protectMutation, verificationConfirmLimiter, controller.verifyEmail);
router.post('/cancel-email-change', protectMutation, requireAuth, controller.cancelEmailChange);
router.get("/me", requireAuth, controller.me);
router.patch('/me', protectMutation, requireAuth, controller.validateProfile,
  (req, res, next) => req.body?.email !== undefined ? verificationSendLimiter(req, res, next) : next(), controller.updateProfile);
router.post("/logout", protectMutation, requireAuth, controller.logout);
router.post("/logout-all", protectMutation, requireAuth, controller.logoutAll);

export default router;
