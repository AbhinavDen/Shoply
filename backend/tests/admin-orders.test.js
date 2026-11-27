import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { validateAdminOrderFilters } from '../modules/orders/admin-order.validation.js';

test('admin order filters enforce statuses and bounded pagination', () => {
  assert.deepEqual(validateAdminOrderFilters({}), { q: '', status: 'all', paymentStatus: 'all', page: 1 });
  assert.equal(validateAdminOrderFilters({ q: '  Alex  ', page: '2' }).q, 'Alex');
  for (const input of [{ page: 0 }, { page: 10001 }, { page: 'invalid' }, { status: 'fake' },
    { paymentStatus: 'paid' }, { q: 'a'.repeat(121) }, { userId: randomUUID() }]) {
    assert.throws(() => validateAdminOrderFilters(input), (error) => error.status === 400);
  }
});

test('admin orders provide authorized, paginated read-only views of saved records', async (t) => {
  const schema = `admin_orders_test_${randomBytes(8).toString('hex')}`;
  const database = new pg.Pool(env.db);
  await database.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  t.after(async () => {
    await pool.end();
    await database.query(`DROP SCHEMA ${schema} CASCADE`);
    await database.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const { default: app } = await import('../app.js');
  const staff = request.agent(app);
  const customer = request.agent(app);
  async function register(agent, email, firstName) {
    const csrf = await agent.get('/api/auth/csrf').expect(200);
    const response = await agent.post('/api/auth/register').set('Origin', env.appOrigin)
      .set('X-CSRF-Token', csrf.body.csrfToken).send({
        firstName, lastName: 'Shopper', email, phoneNumber: '0701234567', password: 'a secure admin order test passphrase',
      }).expect(201);
    return response.body.user.id;
  }
  const staffId = await register(staff, 'staff@example.com', 'Staff');
  const customerId = await register(customer, 'alex@example.com', 'Alex');
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [staffId]);
  const ids = [];
  for (let i = 0; i < 23; i += 1) {
    const id = randomUUID(); ids.push(id);
    await pool.query(`INSERT INTO orders (id, user_id, status, currency, subtotal_minor, delivery_minor,
      total_minor, delivery_address, idempotency_key, request_hash, expires_at, created_at)
      VALUES ($1, $2, $3, 'SEK', 22900, 0, 22900, $4::jsonb, $5, 'private-request-hash', now() + interval '1 hour',
        '2026-11-01'::timestamptz + $6 * interval '1 hour')`,
    [id, i === 0 ? staffId : customerId, i === 1 ? 'shipped' : 'pending_payment',
      JSON.stringify({ recipientName: 'Alex Shopper', addressLine1: 'Testgatan 1', postalCode: '11122', city: 'Stockholm', countryCode: 'SE' }), randomUUID(), i]);
    await pool.query(`INSERT INTO order_items (id, order_id, product_name, sku, quantity, unit_price_minor)
      VALUES ($1, $2, 'Belt snapshot', 'BELT-1', 1, 22900)`, [randomUUID(), id]);
  }
  const paymentId = randomUUID();
  await pool.query(`INSERT INTO payments (id, order_id, idempotency_key, request_hash, amount_minor, currency, status)
    VALUES ($1, $2, $3, 'private-payment-hash', 22900, 'SEK', 'succeeded')`, [paymentId, ids[1], randomUUID()]);

  await t.test('authentication and admin authorization apply to both endpoints', async () => {
    for (const url of ['/api/admin/orders', `/api/admin/orders/${ids[1]}`]) {
      await request(app).get(url).expect(401);
      await customer.get(url).expect(403);
    }
  });
  await t.test('list is newest first with stable pagination across customers', async () => {
    const first = await staff.get('/api/admin/orders').expect(200);
    assert.match(first.headers['cache-control'], /no-store/);
    assert.equal(first.body.orders.length, 20);
    assert.deepEqual(first.body.pagination, { page: 1, limit: 20, total: 23, totalPages: 2 });
    assert.equal(first.body.orders[0].id, ids[22]);
    assert.equal(first.body.orders[0].customer.email, 'alex@example.com');
    assert.equal(first.body.orders[0].paymentStatus, 'not_recorded');
    const second = await staff.get('/api/admin/orders?page=2').expect(200);
    assert.deepEqual(second.body.orders.map((order) => order.id), [ids[2], ids[1], ids[0]]);
    assert.equal(second.body.orders[2].customer.id, staffId);
    assert.equal(second.body.orders[1].paymentStatus, 'succeeded');
    assert.equal(second.body.orders[1].itemCount, 1);
  });
  await t.test('search and filters run against saved data and escape wildcard input', async () => {
    for (const q of ['Alex Shopper', 'alex@example.com']) {
      const result = await staff.get('/api/admin/orders').query({ q }).expect(200);
      assert.equal(result.body.pagination.total, 22);
    }
    const idResult = await staff.get('/api/admin/orders').query({ q: ids[1].slice(0, 8), status: 'shipped', paymentStatus: 'succeeded' }).expect(200);
    assert.deepEqual(idResult.body.orders.map((order) => order.id), [ids[1]]);
    const referenceResult = await staff.get('/api/admin/orders').query({ q: `#${ids[1].slice(0, 8).toUpperCase()}` }).expect(200);
    assert.deepEqual(referenceResult.body.orders.map((order) => order.id), [ids[1]]);
    const literal = await staff.get('/api/admin/orders').query({ q: '%' }).expect(200);
    assert.equal(literal.body.pagination.total, 0);
    const beyond = await staff.get('/api/admin/orders?page=9').expect(200);
    assert.equal(beyond.body.orders.length, 0);
    assert.equal(beyond.body.pagination.total, 23);
    await staff.get('/api/admin/orders?status=invalid').expect(400);
    await staff.get('/api/admin/orders?page=-1').expect(400);
  });
  await t.test('details expose snapshots and safe payment fields without secrets', async () => {
    const result = await staff.get(`/api/admin/orders/${ids[1]}`).expect(200);
    const { order } = result.body;
    assert.equal(order.items[0].name, 'Belt snapshot');
    assert.equal(order.deliveryAddress.addressLine1, 'Testgatan 1');
    assert.equal(order.totalMinor, 22900);
    assert.equal(order.payments[0].status, 'succeeded');
    assert.equal(order.payments[0].amountMinor, 22900);
    assert.deepEqual(order.reversals, []);
    assert.ok(!JSON.stringify(result.body).includes('private-'));
    assert.ok(!JSON.stringify(result.body).includes('password'));
    await staff.get(`/api/admin/orders/${randomUUID()}`).expect(404);
    await staff.get('/api/admin/orders/invalid').expect(400);
    await staff.patch(`/api/admin/orders/${ids[1]}`).send({ status: 'delivered' }).expect(404);
  });
  await t.test('completed reversals are reflected without pretending a refund reached the bank', async () => {
    await pool.query(`INSERT INTO order_cancellations (id, order_id, payment_id, amount_minor, currency, action, status, provider_reversal_id)
      VALUES ($1, $2, $3, 22900, 'SEK', 'refund', 'completed', 'test-reversal')`, [randomUUID(), ids[1], paymentId]);
    const list = await staff.get('/api/admin/orders?paymentStatus=refunded').expect(200);
    assert.equal(list.body.pagination.total, 1);
    assert.equal(list.body.orders[0].paymentStatus, 'refunded');
    const detail = await staff.get(`/api/admin/orders/${ids[1]}`).expect(200);
    assert.equal(detail.body.order.reversals[0].action, 'refund');
    assert.equal(detail.body.order.reversals[0].status, 'completed');
  });
});
