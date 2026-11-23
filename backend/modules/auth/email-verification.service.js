import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { sendEmail } from '../../shared/email.js';
import { httpError } from '../../shared/errors.js';
import * as repository from './auth.repository.js';

export async function sendVerification(userId) {
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const result = await repository.issueEmailVerification(userId, tokenHash);
  if (result.status === 'verified') return { message: 'Your email address is already verified.' };
  if (result.status === 'cooldown') throw httpError(429, 'Please wait one minute before requesting another verification email.');
  const url = new URL('/verify-email', env.appOrigin);
  url.searchParams.set('token', token);
  try {
    await sendEmail({
      to: result.email, subject: 'Verify your Shoply email',
      text: `Confirm your email address for Shoply:\n\n${url.href}\n\nThis link expires in 24 hours. Only the most recent link can be used.\nIf you did not request this, ignore this email.`,
    });
  } catch {
    try { await repository.deleteEmailVerificationToken(userId, tokenHash); }
    catch { console.error('Email verification token cleanup failed.'); }
    throw httpError(503, 'Verification email could not be sent. Please try again later.');
  }
  return { message: 'Verification email sent. Check your inbox and spam folder.' };
}

export async function trySendVerification(userId) {
  try { await sendVerification(userId); }
  catch (error) { if (error.status !== 429) console.error('Email verification delivery failed.'); }
}

export async function verifyEmail(token) {
  try {
    const verified = await repository.verifyEmailToken(createHash('sha256').update(token).digest('hex'));
    if (!verified) throw httpError(400, 'This verification link is invalid or has expired. Request a new one from your profile.');
  } catch (error) {
    if (error.code === '23505') throw httpError(409, 'This email is already in use. Cancel the pending change and choose another address.');
    throw error;
  }
}
