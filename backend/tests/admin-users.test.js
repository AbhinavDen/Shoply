import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { validateAdminUser } from '../modules/auth/admin-user.validation.js';

test('admin user input is strict and bounded', () => {
  assert.deepEqual(validateAdminUser('filters', {}), { q: '', role: 'all', page: 1 });
  for (const input of [{ page: 'bad' }, { page: 10001 }, { role: 'owner' }, { q: 'x'.repeat(121) }, { password: 'secret' }]) {
    assert.throws(() => validateAdminUser('filters', input), { status: 400 });
  }
  assert.throws(() => validateAdminUser('profile', { firstName: 'A', lastName: 'B', phoneNumber: 'bad' }), { status: 400 });
  assert.throws(() => validateAdminUser('role', { role: 'admin' }), { status: 400 });
});

test('admin users protect permissions, private data, roles, sessions and store records', async (t) => {
  const schema = `admin_users_test_${randomBytes(8).toString('hex')}`;
  const database = new pg.Pool(env.db);
  await database.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  t.after(async () => {
    await pool.end(); await database.query(`DROP SCHEMA ${schema} CASCADE`); await database.end(); delete process.env.PGOPTIONS;
  });
  await migrate();
  const { default: app } = await import('../app.js');
  async function register(email) {
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const result = await agent.post('/api/auth/register').set('Origin', env.appOrigin).set('X-CSRF-Token', csrf)
      .send({ firstName: 'Alex', lastName: 'Shopper', phoneNumber: '0701234567', email, password: 'secure admin users test passphrase' }).expect(201);
    return { agent, id: result.body.user.id, csrf };
  }
  const staff = await register('staff@example.com');
  const customer = await register('customer@example.com');
  const removable = await register('removable@example.com');
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [staff.id]);
  function mutation(method, path, body) {
    return staff.agent[method](path).set('Origin', env.appOrigin).set('X-CSRF-Token', staff.csrf).send(body);
  }
  const url = `/api/admin/users/${customer.id}`;
  await t.test('all endpoints require admin; mutations require CSRF', async () => {
    for (const path of ['/api/admin/users', url]) {
      await request(app).get(path).expect(401); await customer.agent.get(path).expect(403);
    }
    for (const [method, path, body] of [['patch', url, {}], ['patch', `${url}/role`, { role: 'admin', expectedRole: 'customer' }], ['post', `${url}/revoke-sessions`, {}], ['delete', url, { confirmEmail: 'customer@example.com' }]]) {
      await customer.agent[method](path).set('Origin', env.appOrigin).set('X-CSRF-Token', customer.csrf).send(body).expect(403);
      await staff.agent[method](path).send(body).expect(403);
    }
  });
  await t.test('list supports pagination and literal searches without exposing credentials', async () => {
    for (let i = 0; i < 19; i += 1) await pool.query(`INSERT INTO users(id, first_name, last_name, phone_number, email, password_hash)
      VALUES($1, 'Paged', 'User', '+46701234567', $2, 'secret-hash')`, [randomUUID(), `paged${i}@example.com`]);
    const result = await staff.agent.get('/api/admin/users').expect(200);
    assert.equal(result.body.users.length, 20); assert.equal(result.body.pagination.total, 22);
    assert.equal((await staff.agent.get('/api/admin/users?page=2')).body.users.length, 2);
    assert.equal((await staff.agent.get('/api/admin/users?q=%25')).body.pagination.total, 0);
    assert.equal((await staff.agent.get('/api/admin/users?role=admin')).body.pagination.total, 1);
    assert.equal((await staff.agent.get('/api/admin/users?q=customer%40example.com')).body.pagination.total, 1);
    const detail = await staff.agent.get(url).expect(200);
    assert.equal(detail.body.user.activeSessions, 1);
    assert.match(detail.headers['cache-control'], /no-store/);
    assert.doesNotMatch(JSON.stringify(detail.body), /password|token|secret-hash|sessionId/);
    await staff.agent.get(`/api/admin/users/${randomUUID()}`).expect(404);
    await staff.agent.get('/api/admin/users/bad-id').expect(400);
  });
  await t.test('profile edits are validated and persisted', async () => {
    const response = await mutation('patch', url, { firstName: 'Updated', lastName: 'Shopper', phoneNumber: '+46701234567' }).expect(200);
    assert.equal(response.body.user.firstName, 'Updated');
    await mutation('patch', url, { firstName: 'A', lastName: 'B', phoneNumber: '+46701234567', email: 'bypass@example.com' }).expect(400);
  });
  await t.test('roles revoke sessions, reject stale writes and protect self', async () => {
    await mutation('patch', `/api/admin/users/${staff.id}/role`, { role: 'customer', expectedRole: 'admin' }).expect(409);
    await mutation('delete', `/api/admin/users/${staff.id}`, { confirmEmail: 'staff@example.com' }).expect(409);
    await mutation('patch', `${url}/role`, { role: 'admin', expectedRole: 'customer' }).expect(200);
    await customer.agent.get('/api/auth/me').expect(401);
    await mutation('patch', `${url}/role`, { role: 'customer', expectedRole: 'customer' }).expect(409);
    await mutation('patch', `${url}/role`, { role: 'customer', expectedRole: 'admin' }).expect(200);
  });
  await t.test('session revocation and confirmed deletion remove access', async () => {
    await mutation('post', `/api/admin/users/${removable.id}/revoke-sessions`, {}).expect(204);
    await removable.agent.get('/api/auth/me').expect(401);
    await mutation('delete', `/api/admin/users/${removable.id}`, { confirmEmail: 'wrong@example.com' }).expect(400);
    await mutation('delete', `/api/admin/users/${removable.id}`, { confirmEmail: 'removable@example.com' }).expect(204);
    await staff.agent.get(`/api/admin/users/${removable.id}`).expect(404);
  });
  await t.test('linked payment profiles block deletion', async () => {
    await pool.query('INSERT INTO braintree_customers(user_id, braintree_customer_id) VALUES ($1, $2)', [customer.id, 'provider-private-id']);
    await mutation('delete', url, { confirmEmail: 'customer@example.com' }).expect(409);
    const result = await staff.agent.get(url).expect(200);
    assert.equal(result.body.user.hasPaymentProfile, true);
    assert.doesNotMatch(JSON.stringify(result.body), /provider-private-id/);
  });
  await t.test('order history is visible and prevents deletion without changing the order', async () => {
    const orderId = randomUUID();
    const owner = (await pool.query("SELECT id FROM users WHERE email = 'paged0@example.com'")).rows[0].id;
    await pool.query(`INSERT INTO orders (id, user_id, status, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, 'pending_payment', 9900, 0, 9900, '{}', $3, 'private-order-hash', now() + interval '1 hour')`, [orderId, owner, randomUUID()]);
    const result = await staff.agent.get(`/api/admin/users/${owner}`).expect(200);
    assert.equal(result.body.user.orderCount, 1);
    assert.equal(result.body.user.orders[0].id, orderId);
    assert.equal(result.body.user.orders[0].totalMinor, 9900);
    assert.doesNotMatch(JSON.stringify(result.body), /private-order-hash/);
    await mutation('delete', `/api/admin/users/${owner}`, { confirmEmail: 'paged0@example.com' }).expect(409);
    assert.equal((await pool.query('SELECT status FROM orders WHERE id = $1', [orderId])).rows[0].status, 'pending_payment');
  });
  await t.test('competing role changes and revoked actor sessions cannot leave a stale admin authorized', async () => {
    // Both admins try to demote the other. Only the transaction authorized first may succeed.
    const other = await register('otherstaff@example.com');
    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [other.id]);
    const results = await Promise.all([
      mutation('patch', `/api/admin/users/${other.id}/role`, { role: 'customer', expectedRole: 'admin' }),
      other.agent.patch(`/api/admin/users/${staff.id}/role`).set('Origin', env.appOrigin).set('X-CSRF-Token', other.csrf)
        .send({ role: 'customer', expectedRole: 'admin' }),
    ]);
    assert.equal(results.filter((result) => result.status === 200).length, 1);
    assert.equal(results.filter((result) => [401, 403].includes(result.status)).length, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM users WHERE role = 'admin'")).rows[0].count, 1);
  });
});
