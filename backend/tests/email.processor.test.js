import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { UnrecoverableError } from 'bullmq';
import { env } from '../config/env.js';
import { processEmailJob } from '../workers/email.processor.js';
import { randomUUID } from 'node:crypto';

test('email processor validates all four email types, sends their templates and propagates failures', async (t) => {
  const verificationUrl = new URL('/verify-email', env.appOrigin);
  verificationUrl.searchParams.set('token', 'a'.repeat(64));
  const data = { to: 'recipient@example.com', verificationUrl: verificationUrl.href };
  const sendMail = t.mock.fn(async () => ({ accepted: [data.to], rejected: [] }));
  t.mock.method(nodemailer, 'createTransport', () => ({ sendMail }));

  await assert.rejects(processEmailJob({ name: 'unknown', data }), UnrecoverableError);
  for (const invalid of [null, {}, { ...data, to: 'invalid' },
    { ...data, verificationUrl: 'not-a-url' },
    { ...data, verificationUrl: 'https://example.invalid/verify-email?token=' + 'a'.repeat(64) },
    { ...data, verificationUrl: new URL('/wrong-path?token=' + 'a'.repeat(64), env.appOrigin).href },
    { ...data, verificationUrl: new URL('/verify-email?token=invalid', env.appOrigin).href }]) {
    await assert.rejects(processEmailJob({ name: 'verification-email', data: invalid }), {
      name: 'UnrecoverableError',
    });
  }
  assert.equal(sendMail.mock.callCount(), 0);

  await processEmailJob({ name: 'verification-email', data });
  const message = sendMail.mock.calls[0].arguments[0];
  assert.equal(message.to, data.to);
  assert.equal(message.subject, 'Verify your Shoply email');
  assert.ok(message.text.includes(verificationUrl.href));
  assert.ok(message.text.includes('24 hours'));

  sendMail.mock.mockImplementation(async () => { throw new Error('Private SMTP details'); });
  await assert.rejects(processEmailJob({ name: 'verification-email', data }), {
    message: 'Email could not be sent. Please try again later.',
  });

  const resetUrl = new URL('/reset-password', env.appOrigin);
  resetUrl.searchParams.set('token', 'b'.repeat(64));
  const resetData = { to: data.to, resetUrl: resetUrl.href };
  const before = sendMail.mock.callCount();
  for (const invalid of [null, {}, { ...resetData, to: 'invalid' },
    { ...resetData, resetUrl: 'not-a-url' },
    { ...resetData, resetUrl: 'https://example.invalid/reset-password?token=' + 'b'.repeat(64) },
    { ...resetData, resetUrl: verificationUrl.href },
    { ...resetData, resetUrl: new URL('/reset-password?token=invalid', env.appOrigin).href }]) {
    await assert.rejects(processEmailJob({ name: 'password-reset-email', data: invalid }), {
      name: 'UnrecoverableError',
    });
  }
  assert.equal(sendMail.mock.callCount(), before);
  // Job types cannot accidentally send links intended for the other flow.
  await assert.rejects(processEmailJob({ name: 'verification-email', data: {
    to: data.to, verificationUrl: resetUrl.href,
  } }), UnrecoverableError);

  sendMail.mock.mockImplementation(async () => ({ accepted: [data.to], rejected: [] }));
  await processEmailJob({ name: 'password-reset-email', data: resetData });
  const resetMessage = sendMail.mock.calls.at(-1).arguments[0];
  assert.equal(resetMessage.to, data.to);
  assert.equal(resetMessage.subject, 'Reset your Shoply password');
  assert.ok(resetMessage.text.includes(resetUrl.href));
  assert.ok(resetMessage.text.includes('30 minutes'));
  assert.ok(resetMessage.text.includes('Your password has not changed.'));

  sendMail.mock.mockImplementation(async () => { throw new Error('Private SMTP details'); });
  await assert.rejects(processEmailJob({ name: 'password-reset-email', data: resetData }), {
    message: 'Email could not be sent. Please try again later.',
  });

  const orderData = {
    to: data.to, orderId: randomUUID(), currency: 'SEK', totalMinor: 24900,
    items: [{ name: 'Cup', quantity: 2, unitPriceMinor: 12450 }],
  };
  const beforeAlerts = sendMail.mock.callCount();
  for (const [name, invalid] of [
    ['password-changed-email', { to: 'invalid' }],
    ['order-confirmation-email', { ...orderData, orderId: 'invalid' }],
    ['order-confirmation-email', { ...orderData, totalMinor: -1 }],
    ['order-confirmation-email', { ...orderData, currency: 'INVALID' }],
    ['order-confirmation-email', { ...orderData, items: [] }],
    ['order-confirmation-email', { ...orderData, items: [{ name: 'Cup', quantity: 0, unitPriceMinor: 12450 }] }],
  ]) {
    await assert.rejects(processEmailJob({ name, data: invalid }), UnrecoverableError);
  }
  assert.equal(sendMail.mock.callCount(), beforeAlerts);
  sendMail.mock.mockImplementation(async () => ({ accepted: [data.to], rejected: [] }));
  await processEmailJob({ name: 'password-changed-email', data: { to: data.to } });
  const alert = sendMail.mock.calls.at(-1).arguments[0];
  assert.equal(alert.subject, 'Your Shoply password was changed');
  assert.ok(alert.text.includes(new URL('/forgot-password', env.appOrigin).href));
  await processEmailJob({ name: 'order-confirmation-email', data: orderData });
  const confirmation = sendMail.mock.calls.at(-1).arguments[0];
  assert.equal(confirmation.subject, 'Your Shoply order has been received');
  assert.ok(confirmation.text.includes(orderData.orderId));
  assert.ok(confirmation.text.includes('awaiting payment'));
  assert.ok(confirmation.text.includes('2 × Cup'));
  assert.ok(confirmation.text.includes(new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(249)));
  assert.ok(confirmation.text.includes(new URL('/orders', env.appOrigin).href));
  sendMail.mock.mockImplementation(async () => { throw new Error('Private SMTP details'); });
  for (const [name, payload] of [['password-changed-email', { to: data.to }], ['order-confirmation-email', orderData]]) {
    await assert.rejects(processEmailJob({ name, data: payload }), {
      message: 'Email could not be sent. Please try again later.',
    });
  }
});
