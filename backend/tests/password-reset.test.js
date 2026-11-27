import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import argon2 from 'argon2';
import pg from 'pg';
import request from 'supertest';
import { emailQueue } from '../shared/queues/email.queue.js';
import { env } from '../config/env.js';
import { validate } from '../modules/auth/auth.validation.js';

const originalPassword = 'original secure test passphrase';
const newPassword = 'replacement secure test passphrase';

test('reset validation accepts only a 64-character hex token and a strong password', () => {
  const valid = { token: 'a'.repeat(64), password: newPassword };
  assert.deepEqual(validate('resetPassword', valid), valid);
  for (const input of [{}, null, [], { ...valid, token: 'short' }, { ...valid, token: 'z'.repeat(64) },
    { ...valid, password: 'short' }, { ...valid, password: 'x'.repeat(129) },
    { ...valid, userId: randomUUID() }, { ...valid, confirmPassword: newPassword }]) {
    assert.throws(() => validate('resetPassword', input), { status: 400 });
  }
});

test('password reset is atomic, single-use and revokes existing sessions', async (t) => {
  const schema = `reset_submit_${randomBytes(8).toString('hex')}`;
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
  const enqueue = t.mock.method(emailQueue, 'add', async () => ({ id: 'reset-test-job' }));
  t.mock.method(console, 'error', () => {});
  const { default: app } = await import('../app.js');
  const service = await import('../modules/auth/auth.service.js');
  const repository = await import('../modules/auth/auth.repository.js');
  const { passwordResetSubmitLimiter, passwordResetLimiter } = await import('../shared/rateLimits.js');
  const owner = await service.register({ firstName: 'Reset', lastName: 'Owner', phoneNumber: '+46701234567', email: 'owner@example.com', password: originalPassword });
  const other = await service.register({ firstName: 'Other', lastName: 'Owner', phoneNumber: '+46701234567', email: 'other@example.com', password: originalPassword });
  const ownerId = owner.user.id;
  const originalHash = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [ownerId])).rows[0].password_hash;
  const agent = request.agent(app);
  const csrf = await agent.get('/api/auth/csrf').expect(200);
  const post = (body, origin = env.appOrigin) => agent.post('/api/auth/reset-password')
    .set('Origin', origin).set('X-CSRF-Token', csrf.body.csrfToken).send(body);
  const stored = async () => (await pool.query('SELECT password_hash FROM users WHERE id = $1', [ownerId])).rows[0].password_hash;
  const tokenRow = async () => (await pool.query('SELECT * FROM password_reset_tokens WHERE user_id = $1', [ownerId])).rows[0];
  async function issueLink() {
    await service.requestPasswordReset('owner@example.com');
    const [name, data] = enqueue.mock.calls.at(-1).arguments;
    assert.equal(name, 'password-reset-email');
    return new URL(data.resetUrl).searchParams.get('token');
  }
  t.beforeEach(async () => {
    passwordResetSubmitLimiter.resetKey('127.0.0.1');
    passwordResetLimiter.resetKey('127.0.0.1');
    await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [ownerId]);
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [ownerId, originalHash]);
  });

  await t.test('the emailed token changes only its account; old passwords and device cookies stop working', async () => {
    const secondDevice = await service.login({ email: 'owner@example.com', password: originalPassword });
    await service.requestPasswordReset('other@example.com');
    const token = await issueLink();
    const result = await post({ token, password: newPassword }).expect(200);
    assert.deepEqual(enqueue.mock.calls.at(-1).arguments, ['password-changed-email', { to: 'owner@example.com' }]);
    assert.deepEqual(result.body, { message: 'Your password has been reset. Sign in with your new password.' });
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.match(result.headers['set-cookie'].join(';'), /shoply_session=;/);
    assert.ok(await argon2.verify(await stored(), newPassword));
    assert.notEqual(await stored(), newPassword);
    assert.equal(await tokenRow(), undefined);
    assert.equal((await pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [ownerId])).rowCount, 0);
    for (const token of [owner.token, secondDevice.token]) {
      await request(app).get('/api/auth/me').set('Cookie', `shoply_session=${token}`).expect(401);
    }
    await request(app).get('/api/auth/me').set('Cookie', `shoply_session=${other.token}`).expect(200);
    assert.equal((await pool.query('SELECT 1 FROM password_reset_tokens WHERE user_id = $1', [other.user.id])).rowCount, 1);
    await assert.rejects(service.login({ email: 'owner@example.com', password: originalPassword }), { status: 401 });
    assert.equal((await service.login({ email: 'owner@example.com', password: newPassword })).user.id, ownerId);
    const notifications = enqueue.mock.calls.filter((call) => call.arguments[0] === 'password-changed-email').length;
    await post({ token, password: originalPassword }).expect(400);
    assert.equal(enqueue.mock.calls.filter((call) => call.arguments[0] === 'password-changed-email').length, notifications);
    assert.ok(await argon2.verify(await stored(), newPassword));
  });

  await t.test('missing CSRF, foreign origin and invalid bodies cannot consume a valid token', async () => {
    const token = await issueLink();
    await request(app).post('/api/auth/reset-password').send({ token, password: newPassword }).expect(403);
    await post({ token, password: newPassword }, 'https://attacker.example').expect(403);
    await post({ token, password: 'short' }).expect(400);
    await post({ token, password: newPassword, userId: other.user.id }).expect(400);
    assert.ok(await tokenRow());
    assert.equal(await stored(), originalHash);
  });

  await t.test('expired, unknown and stored hash values all fail without changing the password', async () => {
    const token = await issueLink();
    const hashed = createHash('sha256').update(token).digest('hex');
    const unknown = await post({ token: '0'.repeat(64), password: newPassword }).expect(400);
    const hashAttempt = await post({ token: hashed, password: newPassword }).expect(400);
    await pool.query("UPDATE password_reset_tokens SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE user_id = $1", [ownerId]);
    const expired = await post({ token, password: newPassword }).expect(400);
    assert.deepEqual(unknown.body, expired.body);
    assert.deepEqual(hashAttempt.body, expired.body);
    assert.equal(await stored(), originalHash);
  });

  await t.test('requesting a replacement invalidates the earlier emailed token', async () => {
    const previous = await issueLink();
    await pool.query("UPDATE password_reset_tokens SET created_at = now() - interval '61 seconds' WHERE user_id = $1", [ownerId]);
    const replacement = await issueLink();
    assert.notEqual(previous, replacement);
    await post({ token: previous, password: newPassword }).expect(400);
    await post({ token: replacement, password: newPassword }).expect(200);
  });

  await t.test('concurrent submissions can consume the same link only once', async () => {
    const token = await issueLink();
    const responses = await Promise.all([post({ token, password: newPassword }), post({ token, password: originalPassword })]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400]);
    const winningPassword = responses[0].status === 200 ? newPassword : originalPassword;
    assert.ok(await argon2.verify(await stored(), winningPassword));
    assert.equal(await tokenRow(), undefined);
  });

  await t.test('a failed transaction preserves the token, original password and sessions', async () => {
    const session = await service.login({ email: 'owner@example.com', password: originalPassword });
    const token = await issueLink();
    await pool.query(`CREATE FUNCTION reject_session_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test-only failure'; END; $$`);
    await pool.query('CREATE TRIGGER reject_session_delete BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION reject_session_delete()');
    try {
      const result = await post({ token, password: newPassword }).expect(500);
      assert.deepEqual(result.body, { message: 'Internal server error' });
      assert.equal(await stored(), originalHash);
      assert.ok(await tokenRow());
      await request(app).get('/api/auth/me').set('Cookie', `shoply_session=${session.token}`).expect(200);
    } finally {
      await pool.query('DROP TRIGGER reject_session_delete ON sessions');
      await pool.query('DROP FUNCTION reject_session_delete()');
    }
    await post({ token, password: newPassword }).expect(200);
  });

  await t.test('stale password verification cannot create a session after password reset', async () => {
    const token = await issueLink();
    await post({ token, password: newPassword }).expect(200);
    const saved = await repository.insertSessionIfPasswordMatches({ id: randomUUID(), userId: ownerId, expiresAt: new Date(Date.now() + 60_000) }, originalHash, 'owner@example.com');
    assert.equal(saved, false);
    assert.equal((await pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [ownerId])).rowCount, 0);
  });

  await t.test('a pending email change preserves the current login and its reset links until verified', async () => {
    const token = await issueLink();
    await repository.updateProfile(ownerId, { phoneNumber: '+46701234568' });
    assert.ok(await tokenRow());
    await repository.updateProfile(ownerId, { email: 'changed@example.com' });
    assert.ok(await tokenRow());
    assert.equal((await repository.findById(ownerId)).email, 'owner@example.com');
    assert.equal((await repository.findById(ownerId)).pending_email, 'changed@example.com');
    assert.equal(await repository.savePasswordResetToken(ownerId, 'changed@example.com', 'b'.repeat(64)), false);
    await post({ token, password: newPassword }).expect(200);
    await repository.cancelEmailChange(ownerId);
  });

  await t.test('the submit endpoint has a separate limit of ten attempts per IP', async () => {
    const token = await issueLink();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await post({ token: 'short', password: newPassword }).expect(400);
    }
    await post({ token, password: newPassword }).expect(429);
    assert.equal(await stored(), originalHash);
    assert.ok(await tokenRow());
  });
});
