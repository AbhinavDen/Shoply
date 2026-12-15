import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { emailQueue } from '../shared/queues/email.queue.js';

test('email verification, resends and pending email changes use single-use database tokens', async (t) => {
  const schema = `verification_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const send = t.mock.fn(async (message) => ({ accepted: [message.to], rejected: [] }));
  t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: send }));
  const enqueue = t.mock.method(emailQueue, 'add', async () => ({ id: 'verification-test-job' }));
  const logs = t.mock.method(console, 'error', () => {});
  const { default: app } = await import('../app.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const service = await import('../modules/auth/auth.service.js');
  const repository = await import('../modules/auth/auth.repository.js');
  const { verificationSendLimiter, verificationConfirmLimiter } = await import('../shared/rateLimits.js');
  let agent;
  let csrf;
  let user;
  let serial = 0;
  const password = 'a long secure testing passphrase';
  const tokenFromMail = () => new URL(enqueue.mock.calls.at(-1).arguments[1].verificationUrl).searchParams.get('token');
  const post = (route, body = {}) => agent.post(`/api/auth/${route}`).set('Origin', env.appOrigin).set('X-CSRF-Token', csrf).send(body);
  const patch = (body) => agent.patch('/api/auth/me').set('Origin', env.appOrigin).set('X-CSRF-Token', csrf).send(body);
  const read = () => repository.findById(user.id);
  async function advanceCooldown() {
    // Leave room for host/VM clock skew when the service compares against Date.now().
    await pool.query("UPDATE users SET email_verification_sent_at = now() - interval '2 minutes' WHERE id = $1", [user.id]);
    await pool.query("UPDATE email_verification_tokens SET created_at = LEAST(created_at, now() - interval '2 minutes') WHERE user_id = $1", [user.id]);
  }
  t.beforeEach(async () => {
    verificationSendLimiter.resetKey('127.0.0.1');
    verificationConfirmLimiter.resetKey('127.0.0.1');
    agent = request.agent(server);
    csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const result = await post('register', { firstName: 'Verify', lastName: 'Tester', phoneNumber: '0701234567', email: `user${++serial}@example.com`, password }).expect(201);
    user = result.body.user;
  });

  await t.test('signup queues a 24-hour link without sending SMTP; confirmation works signed out', async () => {
    assert.equal(user.emailVerified, false);
    assert.equal(user.pendingEmail, null);
    const token = tokenFromMail();
    assert.match(token, /^[a-f0-9]{64}$/);
    const [jobName, mail] = enqueue.mock.calls.at(-1).arguments;
    assert.equal(jobName, 'verification-email');
    assert.equal(send.mock.callCount(), 0);
    assert.equal(mail.to, user.email);
    const url = new URL(mail.verificationUrl);
    assert.equal(url.origin, env.appOrigin);
    assert.equal(url.pathname, '/verify-email');
    const stored = (await pool.query('SELECT * FROM email_verification_tokens WHERE user_id = $1', [user.id])).rows[0];
    assert.equal(stored.token_hash, createHash('sha256').update(token).digest('hex'));
    assert.equal(stored.expires_at - stored.created_at, 24 * 60 * 60_000);
    const visitor = request.agent(server);
    const visitorCsrf = (await visitor.get('/api/auth/csrf')).body.csrfToken;
    const result = await visitor.post('/api/auth/verify-email').set('Origin', env.appOrigin).set('X-CSRF-Token', visitorCsrf).send({ token }).expect(200);
    assert.equal(result.headers['set-cookie'], undefined);
    await visitor.get('/api/auth/me').expect(401);
    assert.equal((await agent.get('/api/auth/me')).body.user.emailVerified, true);
    assert.equal((await pool.query('SELECT 1 FROM email_verification_tokens WHERE user_id = $1', [user.id])).rowCount, 0);
    await post('verify-email', { token }).expect(400);
  });

  await t.test('resend cooldown and replacement prevent old link reuse', async () => {
    const previous = tokenFromMail();
    const count = enqueue.mock.callCount();
    await post('resend-verification').expect(429);
    assert.equal(enqueue.mock.callCount(), count);
    await advanceCooldown();
    const queued = await post('resend-verification').expect(200);
    assert.equal(queued.body.message, 'Verification email queued. Check your inbox and spam folder shortly.');
    const replacement = tokenFromMail();
    assert.notEqual(replacement, previous);
    await post('verify-email', { token: previous }).expect(400);
    await post('verify-email', { token: replacement }).expect(200);
    const before = enqueue.mock.callCount();
    await post('resend-verification').expect(200);
    assert.equal(enqueue.mock.callCount(), before);
  });

  await t.test('invalid, expired, wrong-purpose and concurrent token submissions are safe', async () => {
    const token = tokenFromMail();
    await post('verify-email', { token: 'bad' }).expect(400);
    await post('verify-email', { token, userId: user.id }).expect(400);
    await post('verify-email', { token: '0'.repeat(64) }).expect(400);
    await post('reset-password', { token, password: 'another secure new passphrase' }).expect(400);
    await pool.query("UPDATE email_verification_tokens SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour' WHERE user_id = $1", [user.id]);
    await post('verify-email', { token }).expect(400);
    assert.equal((await read()).email_verified_at, null);
    await advanceCooldown();
    await post('resend-verification').expect(200);
    const valid = tokenFromMail();
    const results = await Promise.all([post('verify-email', { token: valid }), post('verify-email', { token: valid })]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
  });

  await t.test('pending changes keep the login email until confirmation, then revoke sessions and reset links', async () => {
    await post('verify-email', { token: tokenFromMail() }).expect(200);
    await advanceCooldown();
    const previousCookie = (await service.login({ email: user.email, password })).token;
    await repository.savePasswordResetToken(user.id, user.email, 'a'.repeat(64));
    const result = await patch({ email: 'new-address@example.com' }).expect(200);
    assert.equal(result.body.user.email, user.email);
    assert.equal(result.body.user.pendingEmail, 'new-address@example.com');
    assert.equal(result.body.user.emailVerified, true);
    assert.equal(enqueue.mock.calls.at(-1).arguments[1].to, 'new-address@example.com');
    await assert.rejects(service.login({ email: 'new-address@example.com', password }), { status: 401 });
    await post('verify-email', { token: tokenFromMail() }).expect(200);
    const changed = await read();
    assert.equal(changed.email, 'new-address@example.com');
    assert.equal(changed.pending_email, null);
    assert.ok(changed.email_verified_at);
    const staleLogin = await repository.insertSessionIfPasswordMatches({ id: randomUUID(), userId: user.id,
      expiresAt: new Date(Date.now() + 60_000) }, changed.password_hash, user.email);
    assert.equal(staleLogin, false);
    assert.equal((await pool.query('SELECT 1 FROM password_reset_tokens WHERE user_id = $1', [user.id])).rowCount, 0);
    await request(server).get('/api/auth/me').set('Cookie', `shoply_session=${previousCookie}`).expect(401);
    await assert.rejects(service.login({ email: user.email, password }), { status: 401 });
    assert.equal((await service.login({ email: changed.email, password })).user.id, user.id);
  });

  await t.test('cancel or replacing a pending target invalidates its link without resetting cooldown', async () => {
    const signupToken = tokenFromMail();
    await advanceCooldown();
    await patch({ email: 'cancel@example.com' }).expect(200);
    const cancelledToken = tokenFromMail();
    await post('cancel-email-change').expect(200);
    assert.equal((await read()).pending_email, null);
    await post('verify-email', { token: cancelledToken }).expect(400);
    await post('verify-email', { token: signupToken }).expect(400);
    const before = enqueue.mock.callCount();
    await patch({ email: 'replace@example.com' }).expect(200);
    assert.equal(enqueue.mock.callCount(), before);
    await post('resend-verification').expect(429);
    await advanceCooldown();
    await post('resend-verification').expect(200);
    assert.equal(enqueue.mock.calls.at(-1).arguments[1].to, 'replace@example.com');
  });

  await t.test('uniqueness is checked again when the new email is confirmed and failures roll back', async () => {
    await advanceCooldown();
    await patch({ email: 'contested@example.com' }).expect(200);
    const token = tokenFromMail();
    await service.register({ firstName: 'Other', lastName: 'Tester', phoneNumber: '+46701234567', email: 'contested@example.com', password });
    await post('verify-email', { token }).expect(409);
    assert.equal((await read()).email, user.email);
    assert.equal((await read()).pending_email, 'contested@example.com');
    assert.equal((await pool.query('SELECT 1 FROM email_verification_tokens WHERE user_id = $1', [user.id])).rowCount, 1);
  });

  await t.test('queue failure permits retry and does not undo signup or pending edits', async () => {
    await advanceCooldown();
    enqueue.mock.mockImplementation(async () => { throw new Error('private Redis details'); });
    const failed = await post('resend-verification').expect(503);
    assert.equal(failed.body.message, 'Verification email could not be queued. Please try again later.');
    assert.equal((await pool.query('SELECT 1 FROM email_verification_tokens WHERE user_id = $1', [user.id])).rowCount, 0);
    await patch({ email: 'retry@example.com' }).expect(200);
    assert.equal((await read()).email, user.email);
    assert.equal((await read()).pending_email, 'retry@example.com');
    const registered = await service.register({ firstName: 'Failure', lastName: 'Tester', phoneNumber: '+46701234567', email: 'delivery-failed@example.com', password });
    assert.equal(registered.user.emailVerified, false);
    assert.ok(registered.token);
    assert.ok(logs.mock.callCount());
    enqueue.mock.mockImplementation(async () => ({ id: 'verification-test-job' }));
    await post('resend-verification').expect(200);
  });

  await t.test('queued verification passes through real Redis to the email processor', {
    skip: process.env.TEST_EMAIL_REDIS !== '1', timeout: 15_000,
  }, async (t) => {
    const { Queue, Worker } = await import('bullmq');
    const { createProducerConnection, createWorkerConnection } = await import('../config/redis.js');
    const { EMAIL_QUEUE_NAME } = await import('../shared/queues/email.queue.js');
    const { processEmailJob } = await import('../workers/email.processor.js');
    // Isolate test jobs from every development worker and queue.
    const prefix = `verification-test-${randomUUID()}`;
    const producer = createProducerConnection();
    const consumer = createWorkerConnection();
    const queue = new Queue(EMAIL_QUEUE_NAME, { connection: producer, prefix });
    queue.on('error', () => {});
    const worker = new Worker(EMAIL_QUEUE_NAME, processEmailJob, {
      connection: consumer, prefix, autorun: false,
    });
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
      }
    });
    await queue.waitUntilReady();
    await worker.waitUntilReady();
    t.mock.method(emailQueue, 'add', (...args) => queue.add(...args));
    const before = send.mock.callCount();
    await advanceCooldown();
    await post('resend-verification').expect(200);
    assert.equal(send.mock.callCount(), before);
    const [job] = await queue.getWaiting();
    assert.equal(job.name, 'verification-email');
    assert.equal(job.data.to, user.email);
    const token = new URL(job.data.verificationUrl).searchParams.get('token');
    const delivered = new Promise((resolve, reject) => {
      worker.once('completed', resolve);
      worker.once('failed', () => reject(new Error('Test email delivery failed.')));
      worker.once('error', () => reject(new Error('Test worker failed.')));
    });
    running = worker.run();
    // The main loop settles only on shutdown; observe failures immediately.
    running.catch(() => {});
    await delivered;
    assert.equal(await job.getState(), 'completed');
    assert.equal(send.mock.callCount(), before + 1);
    assert.equal(send.mock.calls.at(-1).arguments[0].to, user.email);
    await post('verify-email', { token }).expect(200);
  });

  await t.test('CSRF, auth and IP limits protect sends and confirmation', async () => {
    const token = tokenFromMail();
    await request(server).post('/api/auth/verify-email').send({ token }).expect(403);
    await agent.post('/api/auth/verify-email').set('Origin', 'https://attacker.example').set('X-CSRF-Token', csrf).send({ token }).expect(403);
    const guest = request.agent(server);
    const guestCsrf = (await guest.get('/api/auth/csrf')).body.csrfToken;
    await guest.post('/api/auth/resend-verification').set('Origin', env.appOrigin).set('X-CSRF-Token', guestCsrf).send({}).expect(401);
    for (let index = 0; index < 5; index += 1) await post('resend-verification').expect(429);
    const blocked = await post('resend-verification').expect(429);
    assert.ok(blocked.headers['retry-after']);
    for (let index = 0; index < 20; index += 1) await post('verify-email', { token: 'bad' }).expect(400);
    await post('verify-email', { token }).expect(429);
    assert.equal((await read()).email_verified_at, null);
  });
});
