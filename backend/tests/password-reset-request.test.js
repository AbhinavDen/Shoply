import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import nodemailer from 'nodemailer';
import { emailQueue } from '../shared/queues/email.queue.js';
import { env } from '../config/env.js';
import { validate } from '../modules/auth/auth.validation.js';

test('forgot-password validates and normalizes exactly one email field', () => {
  assert.deepEqual(validate('forgotPassword', { email: ' USER@example.com ' }), { email: 'user@example.com' });
  for (const body of [{}, [], null, { email: 'invalid' }, { email: 123 },
    { email: 'a'.repeat(255) }, { email: 'user@example.com', userId: randomUUID() }]) {
    assert.throws(() => validate('forgotPassword', body), { status: 400 });
  }
});

test('forgot-password request uses PostgreSQL and never contacts a real SMTP server', async (t) => {
  const schema = `reset_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  const originalSmtp = env.smtp;
  t.after(async () => {
    env.smtp = originalSmtp;
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  env.smtp = { host: 'smtp.example.com', port: 587, user: 'test', password: 'test-only', from: 'sender@example.com' };
  const sendMail = t.mock.fn(async (message) => ({ accepted: [message.to], rejected: [] }));
  t.mock.method(nodemailer, 'createTransport', () => ({ sendMail }));
  const enqueue = t.mock.method(emailQueue, 'add', async () => ({ id: 'reset-test-job' }));
  const log = t.mock.method(console, 'error', () => {});
  const { default: app } = await import('../app.js');
  const { passwordResetLimiter } = await import('../shared/rateLimits.js');
  const repository = await import('../modules/auth/auth.repository.js');
  t.beforeEach(() => passwordResetLimiter.resetKey('127.0.0.1'));
  const id = randomUUID();
  const sessionId = randomUUID();
  await pool.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
    VALUES ($1, 'Reset', 'Tester', '+46701234567', 'user@example.com', 'unchanged-password-hash')`, [id]);
  await pool.query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [sessionId, id]);
  const agent = request.agent(app);
  const csrf = await agent.get('/api/auth/csrf').expect(200);
  const post = (body, origin = env.appOrigin) => agent.post('/api/auth/forgot-password')
    .set('Origin', origin).set('X-CSRF-Token', csrf.body.csrfToken).send(body);
  const confirmation = { message: 'If an account exists for this email, we will send a password reset link.' };
  const readToken = async () => (await pool.query('SELECT * FROM password_reset_tokens WHERE user_id = $1', [id])).rows[0];

  await t.test('CSRF and origin are required; malformed input does not send email', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: 'user@example.com' }).expect(403);
    await post({ email: 'user@example.com' }, 'https://attacker.example').expect(403);
    await agent.post('/api/auth/forgot-password').set('Origin', env.appOrigin)
      .set('X-CSRF-Token', csrf.body.csrfToken).type('form').send({ email: 'user@example.com' }).expect(403);
    await post({ email: 'invalid' }).expect(400);
    await post({ email: 'user@example.com', role: 'admin' }).expect(400);
    assert.equal(enqueue.mock.callCount(), 0);
    assert.equal(sendMail.mock.callCount(), 0);
    assert.equal(await readToken(), undefined);
  });

  let firstHash;
  await t.test('known and unknown emails get identical JSON; only a token hash is stored', async () => {
    const unknown = await post({ email: 'missing@example.com' }).expect(200);
    assert.equal(enqueue.mock.callCount(), 0);
    const known = await post({ email: ' USER@example.com ' }).expect(200);
    assert.deepEqual(known.body, confirmation);
    assert.deepEqual(unknown.body, known.body);
    assert.equal(known.headers['cache-control'], 'no-store');
    assert.equal(known.headers['set-cookie'], undefined);
    assert.equal(enqueue.mock.callCount(), 1);
    assert.equal(sendMail.mock.callCount(), 0);
    const [jobName, mail] = enqueue.mock.calls[0].arguments;
    assert.equal(jobName, 'password-reset-email');
    assert.equal(mail.to, 'user@example.com');
    const link = new URL(mail.resetUrl);
    assert.equal(link.origin, env.appOrigin);
    assert.equal(link.pathname, '/reset-password');
    const rawToken = link.searchParams.get('token');
    assert.match(rawToken, /^[a-f0-9]{64}$/);
    const stored = await readToken();
    firstHash = stored.token_hash;
    assert.equal(firstHash, createHash('sha256').update(rawToken).digest('hex'));
    assert.notEqual(firstHash, rawToken);
    assert.equal(stored.expires_at - stored.created_at, 30 * 60_000);
    assert.equal(JSON.stringify(known.body).includes(rawToken), false);
    assert.equal((await pool.query('SELECT password_hash FROM users WHERE id = $1', [id])).rows[0].password_hash, 'unchanged-password-hash');
    assert.equal((await pool.query('SELECT 1 FROM sessions WHERE id = $1', [sessionId])).rowCount, 1);
  });

  await t.test('cooldown prevents duplicate emails, then a new request replaces the old hash', async () => {
    assert.deepEqual((await post({ email: 'user@example.com' }).expect(200)).body, confirmation);
    assert.equal(enqueue.mock.callCount(), 1);
    await pool.query("UPDATE password_reset_tokens SET created_at = now() - interval '61 seconds' WHERE user_id = $1", [id]);
    await post({ email: 'user@example.com' }).expect(200);
    assert.equal(enqueue.mock.callCount(), 2);
    assert.notEqual((await readToken()).token_hash, firstHash);
    assert.equal((await pool.query('SELECT 1 FROM password_reset_tokens')).rowCount, 1);
    await repository.deletePasswordResetToken(id, firstHash);
    assert.ok(await readToken());
  });

  await t.test('queue failures keep generic confirmation and remove only the failed token', async () => {
    await pool.query("UPDATE password_reset_tokens SET created_at = now() - interval '61 seconds' WHERE user_id = $1", [id]);
    enqueue.mock.mockImplementation(async () => { throw new Error('private Redis details'); });
    assert.deepEqual((await post({ email: 'user@example.com' }).expect(200)).body, confirmation);
    assert.equal(await readToken(), undefined);
    assert.deepEqual(log.mock.calls.at(-1).arguments, ['Password reset email queueing failed.']);
    enqueue.mock.mockImplementation(async () => ({ id: 'reset-test-job' }));
    await post({ email: 'user@example.com' }).expect(200);
    assert.ok(await readToken());
  });

  await t.test('concurrent requests claim only one token during the cooldown', async () => {
    await pool.query("UPDATE password_reset_tokens SET created_at = now() - interval '61 seconds' WHERE user_id = $1", [id]);
    const before = enqueue.mock.callCount();
    await Promise.all([post({ email: 'user@example.com' }).expect(200), post({ email: 'user@example.com' }).expect(200)]);
    assert.equal(enqueue.mock.callCount(), before + 1);
  });

  await t.test('five requests are allowed per IP and the sixth is rate-limited', async () => {
    const before = enqueue.mock.callCount();
    for (let index = 0; index < 5; index += 1) await post({ email: 'missing@example.com' }).expect(200);
    const blocked = await post({ email: 'user@example.com' }).expect(429);
    assert.match(blocked.body.message, /Too many requests/);
    assert.ok(blocked.headers['retry-after']);
    assert.equal(enqueue.mock.callCount(), before);
  });
});
