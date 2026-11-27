import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { env } from '../config/env.js';
import { sendEmail } from '../shared/email.js';

const verificationEmailSchema = z.object({
  to: z.email(),
  verificationUrl: z.url(),
});

const passwordResetEmailSchema = z.object({
  to: z.email(),
  resetUrl: z.url(),
});

const passwordChangedEmailSchema = z.object({ to: z.email() });
const orderConfirmationEmailSchema = z.object({
  to: z.email(),
  orderId: z.uuid(),
  currency: z.literal('SEK'),
  totalMinor: z.number().int().nonnegative().safe(),
  items: z.array(z.object({
    name: z.string().trim().min(1),
    quantity: z.number().int().positive().safe(),
    unitPriceMinor: z.number().int().nonnegative().safe(),
  })).min(1),
});

export async function processEmailJob(job) {
  // Previously only verification-email jobs were supported.
  switch (job.name) {
    case 'verification-email':
      return sendVerificationEmail(job.data);
    case 'password-reset-email':
      return sendPasswordResetEmail(job.data);
    case 'password-changed-email':
      return sendPasswordChangedEmail(job.data);
    case 'order-confirmation-email':
      return sendOrderConfirmationEmail(job.data);
    default:
      throw new UnrecoverableError('Unsupported email job.');
  }
}

async function sendPasswordChangedEmail(data) {
  const parsed = passwordChangedEmailSchema.safeParse(data);
  if (!parsed.success) throw new UnrecoverableError('Invalid password changed email data.');
  await sendEmail({
    to: parsed.data.to,
    subject: 'Your Shoply password was changed',
    text: `Your Shoply password was successfully changed.\n\nIf you did not make this change, recover your account using:\n${new URL('/forgot-password', env.appOrigin).href}\n\nYour password is never included in our emails.`,
  });
}

async function sendOrderConfirmationEmail(data) {
  const parsed = orderConfirmationEmailSchema.safeParse(data);
  if (!parsed.success) throw new UnrecoverableError('Invalid order confirmation email data.');
  const { to, orderId, currency, totalMinor, items } = parsed.data;
  const money = new Intl.NumberFormat('sv-SE', { style: 'currency', currency });
  const lines = items.map((item) => `${item.quantity} × ${item.name} — ${money.format(item.unitPriceMinor / 100)} each`);
  await sendEmail({
    to,
    subject: 'Your Shoply order has been received',
    // This event records order creation, not payment acceptance or shipment.
    text: `We received your order ${orderId}.\n\nStatus at order placement: awaiting payment.\n\n${lines.join('\n')}\n\nOrder total: ${money.format(totalMinor / 100)}\n\nCheck the current status and complete payment from your orders:\n${new URL('/orders', env.appOrigin).href}`,
  });
}

async function sendVerificationEmail(data) {
  const parsed = verificationEmailSchema.safeParse(data);
  if (!parsed.success) throw new UnrecoverableError('Invalid verification email data.');

  const { to, verificationUrl } = parsed.data;
  const url = new URL(verificationUrl);
  if (url.origin !== env.appOrigin || url.pathname !== '/verify-email'
    || !/^[a-f0-9]{64}$/.test(url.searchParams.get('token') || '')) {
    throw new UnrecoverableError('Invalid verification email link.');
  }

  await sendEmail({
    to,
    subject: 'Verify your Shoply email',
    text: `Confirm your email address for Shoply:\n\n${url.href}\n\nThis link expires in 24 hours. Only the most recent link can be used.\nIf you did not request this, ignore this email.`,
  });
}

async function sendPasswordResetEmail(data) {
  const parsed = passwordResetEmailSchema.safeParse(data);
  if (!parsed.success) throw new UnrecoverableError('Invalid password reset email data.');

  const { to, resetUrl } = parsed.data;
  const url = new URL(resetUrl);
  if (url.origin !== env.appOrigin || url.pathname !== '/reset-password'
    || !/^[a-f0-9]{64}$/.test(url.searchParams.get('token') || '')) {
    throw new UnrecoverableError('Invalid password reset email link.');
  }

  await sendEmail({
    to,
    subject: 'Reset your Shoply password',
    text: `We received a request to reset your Shoply password.\n\n${url.href}\n\nThis link expires in 30 minutes. Only the most recent link can be used.\nIf you did not request this, you can ignore this email. Your password has not changed.`,
  });
}
