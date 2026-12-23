import * as service from './auth.service.js';
import { setSessionCookie, clearSessionCookie, sessionCookie } from './auth.cookies.js';
import { validate } from './auth.validation.js';
import * as verification from './email-verification.service.js';
import { z } from 'zod';
import { httpError } from '../../shared/errors.js';

export async function register(req, res) {
  const result = await service.register(validate('register', req.body));
  // Replacing the cookie should also retire this browser's previous session.
  await retirePreviousSession(req);
  setSessionCookie(res, result.token);
  res.status(201).json({ user: result.user });
}

export async function login(req, res) {
  const result = await service.login(validate('login', req.body));
  await retirePreviousSession(req);
  setSessionCookie(res, result.token);
  res.json({ user: result.user });
}

const demoInput = z.object({ role: z.enum(['admin', 'customer']) }).strict();

export async function loginDemo(req, res) {
  const input = demoInput.safeParse(req.body);
  if (!input.success) throw httpError(400, 'Choose the admin or customer demo account.');
  const result = await service.loginDemo(input.data.role);
  await retirePreviousSession(req);
  setSessionCookie(res, result.token);
  res.json({ user: result.user });
}

export async function forgotPassword(req, res) {
  const { email } = validate('forgotPassword', req.body);
  await service.requestPasswordReset(email);
  res.json({ message: 'If an account exists for this email, we will send a password reset link.' });
}

export async function resetPassword(req, res) {
  await service.resetPassword(validate('resetPassword', req.body));
  clearSessionCookie(res);
  res.json({ message: 'Your password has been reset. Sign in with your new password.' });
}

export async function changePassword(req, res) {
  const input = validate('changePassword', req.body);
  const result = await service.changePassword(req.auth.user.id, req.auth.sessionId, input);
  setSessionCookie(res, result.token);
  res.json({ user: result.user, message: 'Password changed. Other devices have been signed out.' });
}

export async function resendVerification(req, res) {
  validate('empty', req.body);
  res.json(await verification.sendVerification(req.auth.user.id));
}

export async function verifyEmail(req, res) {
  const { token } = validate('verifyEmail', req.body);
  await verification.verifyEmail(token);
  res.json({ message: 'Email verified. If you changed your email address, sign in again using the new address.' });
}

export async function cancelEmailChange(req, res) {
  validate('empty', req.body);
  res.json({ user: await service.cancelEmailChange(req.auth.user.id) });
}

async function retirePreviousSession(req) {
  if (!req.cookies[sessionCookie]) return;
  try {
    const previous = await service.authenticate(req.cookies[sessionCookie]);
    await service.logout(previous.sessionId);
  } catch (error) {
    if (error.status !== 401) throw error;
  }
}

export function me(req, res) {
  res.json({ user: req.auth.user });
}

export async function updateProfile(req, res) {
  const input = req.profileInput || validate('profile', req.body);
  const user = await service.updateProfile(req.auth.user.id, input);
  res.json({ user });
}

export function validateProfile(req, _res, next) {
  req.profileInput = validate('profile', req.body);
  next();
}

export async function logout(req, res) {
  await service.logout(req.auth.sessionId);
  clearSessionCookie(res);
  res.status(204).end();
}

export async function logoutAll(req, res) {
  await service.logoutAll(req.auth.user.id);
  clearSessionCookie(res);
  res.status(204).end();
}
