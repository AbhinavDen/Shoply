import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { Queue, Worker } from 'bullmq';
import { env } from '../config/env.js';
import { createProducerConnection, createWorkerConnection } from '../config/redis.js';
import { EMAIL_QUEUE_NAME, getEmailQueue, closeEmailQueue } from '../shared/queues/email.queue.js';
import { processEmailJob } from '../workers/email.processor.js';

test('email jobs retry temporary failures, stop at three attempts and clean up completed jobs', {
  skip: process.env.TEST_EMAIL_REDIS !== '1', timeout: 40_000,
}, async (t) => {
  // Read the real producer defaults, but keep all test jobs in a separate namespace.
  const defaults = getEmailQueue().defaultJobOptions;
  await closeEmailQueue();
  const prefix = `email-retry-test-${randomUUID()}`;
  const producer = createProducerConnection();
  const consumer = createWorkerConnection();
  const queue = new Queue(EMAIL_QUEUE_NAME, {
    connection: producer, prefix, defaultJobOptions: defaults,
  });
  const worker = new Worker(EMAIL_QUEUE_NAME, processEmailJob, {
    connection: consumer, prefix, autorun: false,
  });
  queue.on('error', () => {});
  worker.on('error', () => {});
  let running;
  t.after(async () => {
    try {
      await worker.close();
      await running;
      await queue.obliterate({ force: true });
      await queue.close();
    } finally {
      producer.disconnect();
      consumer.disconnect();
      await closeEmailQueue();
    }
  });
  await queue.waitUntilReady();
  await worker.waitUntilReady();
  await worker.pause();
  running = worker.run();
  running.catch(() => {});

  const url = new URL('/verify-email', env.appOrigin);
  url.searchParams.set('token', 'a'.repeat(64));
  const data = { to: 'recipient@example.com', verificationUrl: url.href };
  let times = [];
  let failures = 1;
  const send = t.mock.fn(async () => {
    times.push(Date.now());
    if (times.length <= failures) throw new Error('Test SMTP unavailable.');
    return { accepted: [data.to], rejected: [] };
  });
  t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: send }));

  async function runJob(name, payload) {
    const job = await queue.add(name, payload);
    const finished = new Promise((resolve) => {
      function finish(event, current) {
        if (current?.id !== job.id) return;
        worker.off('completed', completed);
        worker.off('failed', failed);
        resolve(event);
      }
      const completed = (current) => finish('completed', current);
      const failed = (current, error) => {
        if (error.name === 'UnrecoverableError' || current?.attemptsMade >= defaults.attempts) {
          finish('failed', current);
        }
      };
      worker.on('completed', completed);
      worker.on('failed', failed);
    });
    worker.resume();
    const event = await finished;
    await worker.pause();
    return { job, event };
  }

  await t.test('temporary SMTP failure retries after five seconds and successful jobs are deleted', async () => {
    const { job, event } = await runJob('verification-email', data);
    assert.equal(event, 'completed');
    assert.equal(times.length, 2);
    assert.ok(times[1] - times[0] >= 5000);
    assert.equal(await queue.getJob(job.id), undefined);
  });

  await t.test('persistent SMTP failure stops after three attempts with five- and ten-second backoff', async () => {
    times = [];
    failures = Infinity;
    const { job, event } = await runJob('verification-email', data);
    assert.equal(event, 'failed');
    assert.equal(times.length, 3);
    assert.ok(times[1] - times[0] >= 5000);
    assert.ok(times[2] - times[1] >= 10_000);
    const stored = await queue.getJob(job.id);
    assert.equal(stored.attemptsMade, 3);
    assert.equal(await stored.getState(), 'failed');
    assert.deepEqual(stored.opts.removeOnFail, { age: 86400, count: 100 });
  });

  await t.test('invalid jobs fail once without SMTP delivery or retries', async () => {
    const before = send.mock.callCount();
    for (const [name, payload] of [['unknown-email', data], ['verification-email', {}]]) {
      const { job, event } = await runJob(name, payload);
      assert.equal(event, 'failed');
      assert.equal((await queue.getJob(job.id)).attemptsMade, 1);
    }
    assert.equal(send.mock.callCount(), before);
  });

  await t.test('password reset jobs use the same worker, retry defaults and success cleanup', async () => {
    times = [];
    failures = 0;
    const resetUrl = new URL('/reset-password', env.appOrigin);
    resetUrl.searchParams.set('token', 'b'.repeat(64));
    const { job, event } = await runJob('password-reset-email', {
      to: data.to, resetUrl: resetUrl.href,
    });
    assert.equal(event, 'completed');
    assert.equal(job.opts.attempts, 3);
    assert.deepEqual(job.opts.backoff, { type: 'exponential', delay: 5000 });
    assert.equal(await queue.getJob(job.id), undefined);
    const message = send.mock.calls.at(-1).arguments[0];
    assert.equal(message.subject, 'Reset your Shoply password');
    assert.ok(message.text.includes(resetUrl.href));
    assert.ok(message.text.includes('30 minutes'));
  });

  await t.test('order confirmation and password change alerts use the shared worker and cleanup', async () => {
    failures = 0;
    for (const [name, payload, subject] of [
      ['password-changed-email', { to: data.to }, 'Your Shoply password was changed'],
      ['order-confirmation-email', {
        to: data.to, orderId: randomUUID(), currency: 'SEK', totalMinor: 24900,
        items: [{ name: 'Cup', quantity: 2, unitPriceMinor: 12450 }],
      }, 'Your Shoply order has been received'],
    ]) {
      const { job, event } = await runJob(name, payload);
      assert.equal(event, 'completed');
      assert.equal(job.opts.attempts, 3);
      assert.equal(await queue.getJob(job.id), undefined);
      assert.equal(send.mock.calls.at(-1).arguments[0].subject, subject);
    }
  });
});
