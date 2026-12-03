import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { validateShipment } from '../modules/orders/admin-order.validation.js';

test('shipment validation trims input and rejects unsafe, oversized and extra fields', () => {
  assert.deepEqual(validateShipment({ carrier: ' PostNord ', trackingNumber: ' ABC-123 ' }), { carrier: 'PostNord', trackingNumber: 'ABC-123' });
  for (const input of [undefined, null, {}, { carrier: 'PostNord' },
    { carrier: '', trackingNumber: 'ABC' }, { carrier: 'a'.repeat(101), trackingNumber: 'ABC' },
    { carrier: 'Post\nNord', trackingNumber: 'ABC' }, { carrier: 'PostNord', trackingNumber: 'a'.repeat(121) },
    { carrier: 'PostNord', trackingNumber: 'ABC\n123' }, { carrier: 'PostNord', trackingNumber: '<script>' },
    { carrier: 'PostNord', trackingNumber: 'ABC', status: 'delivered' }]) {
    assert.throws(() => validateShipment(input), (error) => error.status === 400);
  }
});

test('shipping is authorized, atomic, retry-safe and coordinated with cancellations', async (t) => {
  const schema = `shipping_test_${randomBytes(8).toString('hex')}`;
  const database = new pg.Pool(env.db);
  await database.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  t.after(async () => {
    await pool.end(); await database.query(`DROP SCHEMA ${schema} CASCADE`); await database.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const { default: app } = await import('../app.js');
  const { shipAdminOrder, deliverAdminOrder } = await import('../modules/orders/admin-order.service.js');
  const { cancelOwnedOrder } = await import('../modules/orders/order.service.js');
  const staff = request.agent(app), customer = request.agent(app), other = request.agent(app);
  async function post(agent, path, body) {
    const csrf = await agent.get('/api/auth/csrf').expect(200);
    return agent.post(path).set('Origin', env.appOrigin).set('X-CSRF-Token', csrf.body.csrfToken).send(body);
  }
  async function register(agent, email) {
    const result = await post(agent, '/api/auth/register', {
      firstName: 'Shipping', lastName: 'Tester', phoneNumber: '0701234567', email, password: 'a long shipping test password',
    });
    assert.equal(result.status, 201);
    return result.body.user.id;
  }
  const staffId = await register(staff, 'staff@example.com');
  const ownerId = await register(customer, 'customer@example.com');
  await register(other, 'other@example.com');
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [staffId]);
  const shipment = { carrier: 'PostNord', trackingNumber: 'ABC123456789' };
  async function fixture({ status = 'paid', paymentStatus = 'succeeded', amount = 22900, transaction = true } = {}) {
    const id = randomUUID(), paymentId = randomUUID();
    await pool.query(`INSERT INTO orders (id, user_id, status, currency, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, $3, 'SEK', 22900, 0, 22900, '{"recipientName":"Shipping Tester"}', $4, 'test-hash', now() + interval '1 hour')`,
    [id, ownerId, status, randomUUID()]);
    await pool.query(`INSERT INTO order_items (id, order_id, product_name, sku, quantity, unit_price_minor)
      VALUES ($1, $2, 'Belt', 'BELT-1', 1, 22900)`, [randomUUID(), id]);
    if (paymentStatus) await pool.query(`INSERT INTO payments (id, order_id, idempotency_key, request_hash,
      amount_minor, currency, status, provider_transaction_id)
      VALUES ($1, $2, $3, 'payment-hash', $4, 'SEK', $5, $6)`,
    [paymentId, id, randomUUID(), amount, paymentStatus, transaction ? `test-${paymentId}` : null]);
    return { id, paymentId };
  }
  async function unchanged(id) {
    const { rows: [saved] } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    assert.equal(saved.shipped_at, null); assert.equal(saved.tracking_number, null); assert.equal(saved.shipped_by, null);
    return saved;
  }
  await t.test('authentication, authorization, CSRF and validation protect shipping', async () => {
    const { id } = await fixture();
    const path = `/api/admin/orders/${id}/ship`;
    await request(app).post(path).send(shipment).expect(401);
    assert.equal((await post(customer, path, shipment)).status, 403);
    await staff.post(path).set('Origin', env.appOrigin).send(shipment).expect(403);
    const csrf = await staff.get('/api/auth/csrf').expect(200);
    await staff.post(path).set('Origin', 'https://foreign.example').set('X-CSRF-Token', csrf.body.csrfToken).send(shipment).expect(403);
    assert.equal((await post(staff, path, { ...shipment, shippedBy: ownerId })).status, 400);
    assert.equal((await post(staff, '/api/admin/orders/invalid/ship', shipment)).status, 400);
    assert.equal((await post(staff, `/api/admin/orders/${randomUUID()}/ship`, shipment)).status, 404);
    assert.equal((await unchanged(id)).status, 'paid');
  });
  await t.test('successful shipment persists actor/date, leaves prices/items intact and reaches owned reads', async () => {
    const { id } = await fixture();
    const result = await post(staff, `/api/admin/orders/${id}/ship`, shipment);
    assert.equal(result.status, 200);
    assert.equal(result.body.order.status, 'shipped');
    assert.equal(result.body.order.shipment.shippedBy, staffId);
    assert.equal(result.body.order.shipment.carrier, shipment.carrier);
    const { rows: [saved] } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    assert.equal(saved.status, 'shipped'); assert.equal(saved.total_minor, 22900);
    assert.equal(saved.shipped_by, staffId); assert.equal(saved.shipped_at.toISOString(), result.body.order.shipment.shippedAt);
    const detail = await staff.get(`/api/admin/orders/${id}`).expect(200);
    assert.deepEqual(detail.body.order.shipment, result.body.order.shipment);
    for (const url of [`/api/orders/${id}`, `/api/orders?q=${id}&period=all`]) {
      const response = await customer.get(url).expect(200);
      const owned = response.body.order || response.body.orders[0];
      assert.equal(owned.shipment.trackingNumber, shipment.trackingNumber);
      assert.equal(owned.shipment.shippedBy, undefined);
    }
    await other.get(`/api/orders/${id}`).expect(404);
    const items = await pool.query('SELECT cancelled_quantity, quantity FROM order_items WHERE order_id = $1', [id]);
    assert.deepEqual(items.rows, [{ cancelled_quantity: 0, quantity: 1 }]);
    await assert.rejects(cancelOwnedOrder(ownerId, id), (error) => error.status === 409);
  });
  await t.test('unpaid, cancelled, expired and previously shipped orders cannot be shipped', async () => {
    for (const status of ['pending_payment', 'cancelled', 'expired', 'shipped', 'delivered']) {
      const { id } = await fixture({ status });
      assert.equal((await post(staff, `/api/admin/orders/${id}/ship`, shipment)).status, 409);
      assert.equal((await unchanged(id)).status, status);
    }
  });
  await t.test('saved payment must be successful, identified and match the order amount', async () => {
    for (const options of [{ paymentStatus: null }, ...['processing', 'declined', 'unknown', 'refund_required'].map((paymentStatus) => ({ paymentStatus })), { transaction: false }, { amount: 100 }]) {
      const { id } = await fixture(options);
      assert.equal((await post(staff, `/api/admin/orders/${id}/ship`, shipment)).status, 409);
      assert.equal((await unchanged(id)).status, 'paid');
    }
  });
  await t.test('all live reversal states block shipping; a failed reversal does not', async () => {
    for (const status of ['requested', 'unknown', 'accepted', 'completed', 'failed']) {
      const { id, paymentId } = await fixture({ status: 'confirmed' });
      await pool.query(`INSERT INTO order_cancellations (id, order_id, payment_id, amount_minor, currency,
        action, status, provider_reversal_id) VALUES ($1, $2, $3, 22900, 'SEK', 'refund', $4, $5)`,
      [randomUUID(), id, paymentId, status, ['accepted', 'completed'].includes(status) ? 'test-reversal' : null]);
      assert.equal((await post(staff, `/api/admin/orders/${id}/ship`, shipment)).status, status === 'failed' ? 200 : 409);
      if (status !== 'failed') await unchanged(id);
    }
  });
  await t.test('identical concurrent retries preserve one shipment, date and actor; conflicts cannot overwrite', async () => {
    const { id } = await fixture();
    const results = await Promise.all([shipAdminOrder(id, staffId, shipment), shipAdminOrder(id, staffId, shipment)]);
    assert.deepEqual(results[0], results[1]);
    const retry = await post(staff, `/api/admin/orders/${id}/ship`, shipment);
    assert.deepEqual(retry.body, JSON.parse(JSON.stringify(results[0])));
    assert.equal((await post(staff, `/api/admin/orders/${id}/ship`, { ...shipment, trackingNumber: 'DIFFERENT' })).status, 409);
    await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [id]);
    const deliveredRetry = await shipAdminOrder(id, staffId, shipment);
    assert.equal(deliveredRetry.order.status, 'delivered');
    assert.deepEqual(deliveredRetry.order.shipment, results[0].order.shipment);
  });
  await t.test('competing shipment details have only one winner', async () => {
    const { id } = await fixture();
    const results = await Promise.allSettled([shipAdminOrder(id, staffId, shipment), shipAdminOrder(id, staffId, { ...shipment, trackingNumber: 'OTHER' })]);
    assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(results.find((item) => item.status === 'rejected').reason.status, 409);
  });
  await t.test('a failed write rolls back shipment fields and status together', async () => {
    const { id } = await fixture();
    await assert.rejects(shipAdminOrder(id, randomUUID(), shipment));
    assert.equal((await unchanged(id)).status, 'paid');
  });
  await t.test('delivery requires admin authorization, CSRF, a valid ID and an empty body', async () => {
    const { id } = await fixture();
    await shipAdminOrder(id, staffId, shipment);
    const path = `/api/admin/orders/${id}/deliver`;
    await request(app).post(path).send({}).expect(401);
    assert.equal((await post(customer, path, {})).status, 403);
    await staff.post(path).set('Origin', env.appOrigin).send({}).expect(403);
    const csrf = await staff.get('/api/auth/csrf').expect(200);
    await staff.post(path).set('Origin', 'https://foreign.example')
      .set('X-CSRF-Token', csrf.body.csrfToken).send({}).expect(403);
    await staff.post(path).set('Origin', env.appOrigin).set('X-CSRF-Token', csrf.body.csrfToken)
      .type('json').send('null').expect(400);
    for (const body of [[], { status: 'delivered' }, { deliveredBy: ownerId }, { deliveredAt: '2026-01-01' }]) {
      assert.equal((await post(staff, path, body)).status, 400);
    }
    assert.equal((await post(staff, '/api/admin/orders/invalid/deliver', {})).status, 400);
    assert.equal((await post(staff, `/api/admin/orders/${randomUUID()}/deliver`, {})).status, 404);
    const { rows: [saved] } = await pool.query('SELECT status, delivered_at, delivered_by FROM orders WHERE id = $1', [id]);
    assert.deepEqual(saved, { status: 'shipped', delivered_at: null, delivered_by: null });
  });
  await t.test('only recorded shipments can become delivered', async () => {
    for (const status of ['pending_payment', 'paid', 'confirmed', 'cancelled', 'expired', 'shipped']) {
      const { id } = await fixture({ status });
      assert.equal((await post(staff, `/api/admin/orders/${id}/deliver`, {})).status, 409);
      assert.equal((await unchanged(id)).status, status);
    }
  });
  await t.test('delivery persists the actor/date and reaches admin and owned customer reads', async () => {
    const { id } = await fixture();
    await shipAdminOrder(id, staffId, shipment);
    const { rows: [before] } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    const { rows: itemsBefore } = await pool.query('SELECT * FROM order_items WHERE order_id = $1', [id]);
    const response = await post(staff, `/api/admin/orders/${id}/deliver`, {});
    assert.equal(response.status, 200);
    assert.equal(response.body.order.status, 'delivered');
    assert.equal(response.body.order.shipment.deliveredBy, staffId);
    const { rows: [after] } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    assert.equal(after.delivered_at.toISOString(), response.body.order.shipment.deliveredAt);
    assert.equal(after.delivered_by, staffId);
    const { status, delivered_at, delivered_by, updated_at, ...preserved } = after;
    assert.equal(status, 'delivered');
    assert.ok(delivered_at && delivered_by && updated_at);
    assert.deepEqual({ ...before, ...preserved }, before);
    assert.deepEqual((await pool.query('SELECT * FROM order_items WHERE order_id = $1', [id])).rows, itemsBefore);
    const adminRead = await staff.get(`/api/admin/orders/${id}`).expect(200);
    assert.deepEqual(adminRead.body.order.shipment, response.body.order.shipment);
    for (const url of [`/api/orders/${id}`, `/api/orders?q=${id}&period=all`]) {
      const read = await customer.get(url).expect(200);
      const owned = read.body.order || read.body.orders[0];
      assert.equal(owned.status, 'delivered');
      assert.equal(owned.shipment.deliveredAt, response.body.order.shipment.deliveredAt);
      assert.equal(owned.shipment.deliveredBy, undefined);
    }
    await other.get(`/api/orders/${id}`).expect(404);
  });
  await t.test('concurrent delivery confirmations and retries retain the first actor/date', async () => {
    const { id } = await fixture();
    await shipAdminOrder(id, staffId, shipment);
    const results = await Promise.all([deliverAdminOrder(id, staffId), deliverAdminOrder(id, staffId)]);
    assert.deepEqual(results[0], results[1]);
    const retry = await post(staff, `/api/admin/orders/${id}/deliver`, {});
    assert.deepEqual(retry.body, JSON.parse(JSON.stringify(results[0])));
    // Even an internal retry with another actor cannot replace the original record.
    assert.deepEqual(await deliverAdminOrder(id, ownerId), results[0]);
  });
  await t.test('failed delivery writes roll back, and database constraints reject incomplete confirmation', async () => {
    const { id } = await fixture();
    await shipAdminOrder(id, staffId, shipment);
    await assert.rejects(deliverAdminOrder(id, randomUUID()), { code: '23503' });
    const { rows: [saved] } = await pool.query('SELECT status, delivered_at, delivered_by FROM orders WHERE id = $1', [id]);
    assert.deepEqual(saved, { status: 'shipped', delivered_at: null, delivered_by: null });
    await assert.rejects(pool.query('UPDATE orders SET delivered_at = now() WHERE id = $1', [id]), { code: '23514' });
    await assert.rejects(pool.query('UPDATE orders SET delivered_at = now(), delivered_by = $2 WHERE id = $1', [id, staffId]), { code: '23514' });
  });
  await t.test('shipping waits for the cancellation order lock and observes its committed claim', async () => {
    const { id, paymentId } = await fixture();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [id]);
      await client.query(`INSERT INTO order_cancellations (id, order_id, payment_id, amount_minor, currency)
        VALUES ($1, $2, $3, 22900, 'SEK')`, [randomUUID(), id, paymentId]);
      const shipping = shipAdminOrder(id, staffId, shipment);
      const rejected = assert.rejects(shipping, (error) => error.status === 409);
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const { rows } = await pool.query(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity a JOIN pg_locks l ON l.pid = a.pid
          WHERE a.wait_event_type = 'Lock' AND l.relation = $1::regclass AND a.query = $2
        ) AS waiting`, [`${schema}.orders`, 'SELECT * FROM orders WHERE id = $1 FOR UPDATE']);
        if (rows[0].waiting) { waiting = true; break; }
        await delay(10);
      }
      assert.equal(waiting, true, 'shipping must wait on the cancellation transaction before it commits');
      await client.query('COMMIT');
      await rejected;
      await unchanged(id);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
