import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import argon2 from 'argon2';
import request from 'supertest';
import { env } from '../config/env.js';
import { emailQueue } from '../shared/queues/email.queue.js';
import { validate } from '../modules/auth/auth.validation.js';

const oldPassword = 'old secure testing passphrase';
const newPassword = 'new secure testing passphrase';
const input = { currentPassword: oldPassword, newPassword };

test('change-password accepts exactly currentPassword and a different strong newPassword', () => {
  assert.deepEqual(validate('changePassword', input), input);
  for (const body of [{}, null, [], { ...input, currentPassword: '' }, { ...input, newPassword: 'short' },
    { ...input, newPassword: 'x'.repeat(129) }, { ...input, currentPassword: 'x'.repeat(129) },
    { ...input, newPassword: oldPassword }, { ...input, userId: randomUUID() }, { ...input, confirmPassword: newPassword }]) {
    assert.throws(() => validate('changePassword', body), { status: 400 });
  }
});

test('authenticated password changes verify the old password and rotate sessions atomically', async (t) => {
  const schema = `change_password_${randomBytes(8).toString('hex')}`;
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
  const enqueue = t.mock.method(emailQueue, 'add', async () => ({ id: 'password-alert' }));
  t.beforeEach(() => enqueue.mock.resetCalls());
  const { default: app } = await import('../app.js');
  const service = await import('../modules/auth/auth.service.js');
  const repository = await import('../modules/auth/auth.repository.js');
  const { passwordChangeLimiter } = await import('../shared/rateLimits.js');
  const owner = await service.register({ firstName: 'Password', lastName: 'Tester', phoneNumber: '+46701234567', email: 'owner@example.com', password: oldPassword });
  const other = await service.register({ firstName: 'Other', lastName: 'Tester', phoneNumber: '+46701234567', email: 'other@example.com', password: oldPassword });
  const id = owner.user.id;
  const originalHash = (await repository.findById(id)).password_hash;
  let agent;
  let csrf;
  let oldCookie;
  const post = (body = input, origin = env.appOrigin) => agent.post('/api/auth/change-password')
    .set('Origin', origin).set('X-CSRF-Token', csrf).send(body);
  const sessionCount = async () => (await pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [id])).rowCount;
  const resetCount = async () => (await pool.query('SELECT 1 FROM password_reset_tokens WHERE user_id = $1', [id])).rowCount;
  t.beforeEach(async () => {
    passwordChangeLimiter.resetKey('127.0.0.1');
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, originalHash]);
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [id]);
    await repository.savePasswordResetToken(id, 'owner@example.com', 'a'.repeat(64));
    agent = request.agent(app);
    csrf = (await agent.get('/api/auth/csrf').expect(200)).body.csrfToken;
    const login = await agent.post('/api/auth/login').set('Origin', env.appOrigin).set('X-CSRF-Token', csrf)
      .send({ email: 'owner@example.com', password: oldPassword }).expect(200);
    oldCookie = login.headers['set-cookie'].find((value) => value.startsWith('shoply_session=')).split(';')[0];
  });

  await t.test('requires a session, valid CSRF, allowed Origin and strict input', async () => {
    const guest = request.agent(app);
    const token = (await guest.get('/api/auth/csrf')).body.csrfToken;
    await guest.post('/api/auth/change-password').set('Origin', env.appOrigin).set('X-CSRF-Token', token).send(input).expect(401);
    await agent.post('/api/auth/change-password').send(input).expect(403);
    await post(input, 'https://attacker.example').expect(403);
    await post({ ...input, userId: other.user.id }).expect(400);
    await post({ ...input, newPassword: 'short' }).expect(400);
    assert.equal((await repository.findById(id)).password_hash, originalHash);
    assert.equal(await resetCount(), 1);
  });

  await t.test('incorrect current password returns a field error and preserves the login', async () => {
    const result = await post({ ...input, currentPassword: 'incorrect password' }).expect(400);
    assert.equal(result.body.fields.currentPassword, 'Your current password is incorrect.');
    assert.equal(result.headers['set-cookie'], undefined);
    assert.equal((await repository.findById(id)).password_hash, originalHash);
    assert.equal(await resetCount(), 1);
    await agent.get('/api/auth/me').expect(200);
  });

  await t.test('success rotates this browser, signs out other devices and invalidates reset links', async () => {
    const device = await service.login({ email: 'owner@example.com', password: oldPassword });
    const result = await post().expect(200);
    assert.deepEqual(result.body, { user: owner.user, message: 'Password changed. Other devices have been signed out.' });
    assert.equal(result.headers['cache-control'], 'no-store');
    const cookie = result.headers['set-cookie'].find((value) => value.startsWith('shoply_session='));
    assert.match(cookie, /HttpOnly/);
    assert.notEqual(cookie.split(';')[0], oldCookie);
    await agent.get('/api/auth/me').expect(200);
    await request(app).get('/api/auth/me').set('Cookie', oldCookie).expect(401);
    await request(app).get('/api/auth/me').set('Cookie', `shoply_session=${device.token}`).expect(401);
    await request(app).get('/api/auth/me').set('Cookie', `shoply_session=${other.token}`).expect(200);
    assert.equal(await sessionCount(), 1);
    assert.equal(await resetCount(), 0);
    assert.ok(await argon2.verify((await repository.findById(id)).password_hash, newPassword));
    await assert.rejects(service.login({ email: 'owner@example.com', password: oldPassword }), { status: 401 });
    assert.equal((await service.login({ email: 'owner@example.com', password: newPassword })).user.id, id);
    assert.equal(enqueue.mock.callCount(), 1);
    assert.deepEqual(enqueue.mock.calls[0].arguments, ['password-changed-email', { to: 'owner@example.com' }]);
  });

  await t.test('a failure inserting the replacement session rolls back every change', async () => {
    t.mock.method(console, 'error', () => {});
    await pool.query(`CREATE FUNCTION reject_session_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test-only failure'; END; $$`);
    await pool.query('CREATE TRIGGER reject_session_insert BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION reject_session_insert()');
    try {
      const result = await post().expect(500);
      assert.deepEqual(result.body, { message: 'Internal server error' });
      assert.equal((await repository.findById(id)).password_hash, originalHash);
      assert.equal(await sessionCount(), 1);
      assert.equal(await resetCount(), 1);
      assert.equal(enqueue.mock.callCount(), 0);
      await agent.get('/api/auth/me').expect(200);
    } finally {
      await pool.query('DROP TRIGGER reject_session_insert ON sessions');
      await pool.query('DROP FUNCTION reject_session_insert()');
    }
  });

  await t.test('revoking the initiating session or changing the hash blocks stale verified requests', async () => {
    const auth = await service.authenticate(oldCookie.split('=')[1]);
    const session = { id: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 60_000) };
    await repository.deleteSession(auth.sessionId);
    assert.equal(await repository.changePasswordWithSession({ userId: id, sessionId: auth.sessionId, expectedHash: originalHash, passwordHash: 'must-not-save', session }), undefined);
    assert.equal((await repository.findById(id)).password_hash, originalHash);
    assert.equal(await resetCount(), 1);
    assert.equal(await repository.changePasswordWithSession({ userId: id, sessionId: auth.sessionId, expectedHash: 'stale-hash', passwordHash: 'must-not-save', session }), undefined);
  });

  await t.test('concurrent changes using one session cannot both succeed', async () => {
    const results = await Promise.all([post(), post({ ...input, newPassword: 'another secure testing passphrase' })]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 401]);
    assert.equal(await sessionCount(), 1);
    assert.equal(await resetCount(), 0);
  });

  await t.test('five failed attempts are allowed and the sixth is rate-limited', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) await post({ ...input, currentPassword: 'incorrect password' }).expect(400);
    const result = await post().expect(429);
    assert.ok(result.headers['retry-after']);
    assert.equal((await repository.findById(id)).password_hash, originalHash);
    await agent.get('/api/auth/me').expect(200);
  });

  await t.test('notification queue failure does not undo a committed password change', async (t) => {
    t.mock.method(emailQueue, 'add', async () => { throw new Error('Test Redis failure'); });
    const log = t.mock.method(console, 'error', () => {});
    await post().expect(200);
    assert.ok(await argon2.verify((await repository.findById(id)).password_hash, newPassword));
    await agent.get('/api/auth/me').expect(200);
    assert.deepEqual(log.mock.calls.at(-1).arguments, ['Notification could not be queued.']);
  });
});
