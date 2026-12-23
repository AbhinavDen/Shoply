import { createHash, randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { SignJWT, jwtVerify, errors } from 'jose';
import { env } from '../../config/env.js';
import { httpError } from '../../shared/errors.js';
// import { sendEmail } from '../../shared/email.js'; // Previous direct delivery.
import { emailQueue } from '../../shared/queues/email.queue.js';
import { queueNotification } from '../../shared/notifications.js';
import * as repository from './auth.repository.js';
import { trySendVerification } from './email-verification.service.js';
import { demoAccounts } from './demo-accounts.js';

const key = new TextEncoder().encode(env.jwtSecret);
const issuer = 'shoply-api';
const audience = 'shoply-web';
const hashOptions = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
// Use a real hash even when an email is unknown, reducing login timing differences.
const dummyHash = await argon2.hash(randomBytes(32), hashOptions);

export function publicUser(user) {
  return {
    id: user.id, firstName: user.first_name, lastName: user.last_name,
    phoneNumber: user.phone_number, email: user.email, role: user.role,
    emailVerified: !!user.email_verified_at, pendingEmail: user.pending_email || null,
  };
}

async function newSession(userId) {
  const now = Math.floor(Date.now() / 1000);
  const session = { id: randomUUID(), userId, expiresAt: new Date((now + env.sessionSeconds) * 1000) };
  const token = await new SignJWT({ sid: session.id }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId).setIssuer(issuer).setAudience(audience).setIssuedAt(now)
    .setExpirationTime(now + env.sessionSeconds).sign(key);
  return { session, token };
}

export async function register(input) {
  const id = randomUUID();
  const passwordHash = await argon2.hash(input.password, hashOptions);
  const { session, token } = await newSession(id);
  try {
    const user = await repository.createUserWithSession({ ...input, id, passwordHash }, session);
    await trySendVerification(user.id);
    return { user: publicUser(user), token };
  } catch (error) {
    if (error.code === '23505') throw httpError(409, 'An account with this email already exists. Try signing in.');
    throw error;
  }
}

export async function login(input) {
  const user = await repository.findByEmail(input.email);
  const valid = await argon2.verify(user?.password_hash || dummyHash, input.password);
  if (!user || !valid) throw httpError(401, 'Email or password is incorrect.');
  const { session, token } = await newSession(user.id);
  const saved = await repository.insertSessionIfPasswordMatches(session, user.password_hash, user.email);
  if (!saved) throw httpError(401, 'Email or password is incorrect.');
  return { user: publicUser(user), token };
}

export async function loginDemo(role) {
  if (!env.publicDemo) throw httpError(404, 'Demo sign-in is unavailable.');
  const account = demoAccounts[role];
  const user = await repository.findById(account.id);
  if (user?.role !== role || user.email !== account.email) {
    throw httpError(503, 'This demo account is temporarily unavailable.');
  }
  const { session, token } = await newSession(user.id);
  const saved = await repository.insertSessionIfPasswordMatches(session, user.password_hash, user.email);
  if (!saved) throw httpError(503, 'This demo account is temporarily unavailable.');
  return { user: publicUser(user), token };
}

export async function requestPasswordReset(email) {
  const user = await repository.findByEmail(email);
  if (!user) return;

  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const saved = await repository.savePasswordResetToken(user.id, email, tokenHash);
  if (!saved) return;

  // Use the configured frontend origin, never the incoming request's Host header.
  const resetUrl = new URL('/reset-password', env.appOrigin);
  resetUrl.searchParams.set('token', token);
  try {
    // Previous direct delivery, kept for comparison:
    // await sendEmail({
    //   to: user.email,
    //   subject: 'Reset your Shoply password',
    //   text: `We received a request to reset your Shoply password.\n\n${resetUrl.href}\n\nThis link expires in 30 minutes. Only the most recent link can be used.\nIf you did not request this, you can ignore this email. Your password has not changed.`,
    // });
    await emailQueue.add('password-reset-email', {
      to: user.email,
      resetUrl: resetUrl.href,
    });
  } catch {
    // Keep queueing failures from revealing whether this account exists.
    // console.error('Password reset email delivery failed.');
    console.error('Password reset email queueing failed.');
    try {
      // A failed older request must not delete a newer request's token.
      await repository.deletePasswordResetToken(user.id, tokenHash);
    } catch {
      console.error('Password reset token cleanup failed.');
    }
  }
}

export async function resetPassword({ token, password }) {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const passwordHash = await argon2.hash(password, hashOptions);
  const changed = await repository.completePasswordReset(tokenHash, passwordHash);
  if (!changed) throw httpError(400, 'This reset link is invalid or has expired. Please request a new one.');
  await queueNotification('password-changed-email', { to: changed.email });
}

export async function changePassword(userId, sessionId, { currentPassword, newPassword }) {
  const user = await repository.findById(userId);
  if (!user) throw httpError(401, 'Please sign in to continue.');
  const valid = await argon2.verify(user.password_hash, currentPassword);
  if (!valid) throw httpError(400, 'Your current password is incorrect.', { currentPassword: 'Your current password is incorrect.' });
  const passwordHash = await argon2.hash(newPassword, hashOptions);
  const { session, token } = await newSession(userId);
  const updated = await repository.changePasswordWithSession({
    userId, sessionId, expectedHash: user.password_hash, passwordHash, session,
  });
  if (!updated) throw httpError(401, 'Your session has expired. Please sign in again.');
  await queueNotification('password-changed-email', { to: updated.email });
  return { user: publicUser(updated), token };
}

export async function authenticate(token) {
  if (!token) throw httpError(401, 'Please sign in to continue.');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'], issuer, audience, typ: 'JWT',
      requiredClaims: ['sub', 'sid', 'iat', 'exp'], maxTokenAge: `${env.sessionSeconds}s`,
    }));
  } catch (error) {
    if (error instanceof errors.JOSEError) throw httpError(401, 'Your session has expired. Please sign in again.');
    throw error;
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (typeof payload.sid !== 'string' || !uuid.test(payload.sid) || !uuid.test(payload.sub)) {
    throw httpError(401, 'Invalid session.');
  }
  const user = await repository.findSessionUser(payload.sid, payload.sub);
  if (!user) throw httpError(401, 'Your session has expired. Please sign in again.');
  return { user: publicUser(user), sessionId: payload.sid };
}

export const logout = repository.deleteSession;

export async function updateProfile(userId, input) {
  try {
    // Phone ownership verification remains a separate feature.
    const user = await repository.updateProfile(userId, input);
    if (!user) throw httpError(401, 'Please sign in to continue.');
    if (input.email && user.pending_email === input.email) await trySendVerification(user.id);
    return publicUser(user);
  } catch (error) {
    if (error.code === '23505') throw httpError(409, 'This email is already in use.', { email: 'This email is already in use.' });
    throw error;
  }
}
export const logoutAll = repository.deleteUserSessions;
export async function cancelEmailChange(userId) {
  return publicUser(await repository.cancelEmailChange(userId));
}
