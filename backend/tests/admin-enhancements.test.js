import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { validateShipmentCorrection } from '../modules/orders/admin-order.validation.js';

test('corrections validate versions, reasons, retry keys and strict shipment fields', () => {
  const body = { carrier: ' PostNord ', trackingNumber: ' NEW-123 ', reason: ' Typo ', expectedVersion: 1 };
  const key = randomUUID();
  assert.equal(validateShipmentCorrection(body, key).reason, 'Typo');
  for (const input of [{ ...body, reason: '' }, { ...body, reason: 'x'.repeat(501) },
    { ...body, expectedVersion: 0 }, { ...body, expectedVersion: '1' }, { ...body, adminId: randomUUID() }]) {
    assert.throws(() => validateShipmentCorrection(input, key), (error) => error.status === 400);
  }
  assert.throws(() => validateShipmentCorrection(body, undefined), (error) => error.status === 400);
});

test('admin corrections and dashboard use real records with safe access and concurrency', async (t) => {
  const schema = `admin_features_${randomBytes(8).toString('hex')}`;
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
  const { shipAdminOrder, correctAdminShipment } = await import('../modules/orders/admin-order.service.js');
  const staff = request.agent(app), second = request.agent(app), customer = request.agent(app);
  async function mutate(agent, method, url, body, key = randomUUID()) {
    const csrf = await agent.get('/api/auth/csrf').expect(200);
    return agent[method](url).set('Origin', env.appOrigin).set('X-CSRF-Token', csrf.body.csrfToken).set('Idempotency-Key', key).send(body);
  }
  async function register(agent, name) {
    const response = await mutate(agent, 'post', '/api/auth/register', { firstName: name, lastName: 'Tester', phoneNumber: '0701234567', email: `${name.toLowerCase()}@example.com`, password: 'a long admin enhancements test password' });
    assert.equal(response.status, 201); return response.body.user.id;
  }
  const staffId = await register(staff, 'Admin'), secondId = await register(second, 'Second'), ownerId = await register(customer, 'Customer');
  await pool.query("UPDATE users SET role = 'admin' WHERE id = ANY($1::uuid[])", [[staffId, secondId]]);
  await t.test('empty dashboard returns honest zeros and a complete series', async () => {
    await request(app).get('/api/admin/dashboard').expect(401);
    await customer.get('/api/admin/dashboard').expect(403);
    await staff.get('/api/admin/dashboard?days=999').expect(400);
    const { body } = await staff.get('/api/admin/dashboard?days=7').expect(200);
    assert.equal(body.orders.total, 0); assert.equal(body.payments.successfulPaymentsMinor, 0);
    assert.equal(body.products.total, 0); assert.equal(body.orders.daily.length, 7);
    assert.ok(body.orders.daily.every((day) => day.count === 0));
  });
  async function orderFixture(status, age = 0, paymentStatus = 'succeeded') {
    const id = randomUUID(), paymentId = randomUUID();
    await pool.query(`INSERT INTO orders (id, user_id, status, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at, created_at)
      VALUES ($1,$2,$3,10000,0,10000,'{"recipientName":"Customer Tester"}',$4,'private',now() + interval '1 hour',now() - $5 * interval '1 day')`, [id, ownerId, status, randomUUID(), age]);
    await pool.query(`INSERT INTO payments (id, order_id, idempotency_key, request_hash, amount_minor, currency, status, provider_transaction_id, created_at)
      VALUES ($1,$2,$3,'private',10000,'SEK',$4,$5,now() - $6 * interval '1 day')`, [paymentId, id, randomUUID(), paymentStatus, `provider-${paymentId}`, age]);
    return { id, paymentId };
  }
  const original = await orderFixture('paid');
  const initial = await shipAdminOrder(original.id, staffId, { carrier: 'PostNord', trackingNumber: 'OLD-123' });
  assert.equal(initial.order.shipment.version, 1);
  const ready = await orderFixture('paid');
  const refunded = await orderFixture('cancelled');
  await orderFixture('pending_payment', 100, 'unknown');
  await pool.query(`INSERT INTO order_cancellations (id, order_id, payment_id, amount_minor, currency, action, status, provider_reversal_id)
    VALUES ($1,$2,$3,10000,'SEK','refund','completed','test-reversal')`, [randomUUID(), refunded.id, refunded.paymentId]);
  const category = randomUUID();
  await pool.query("INSERT INTO categories (id,name,slug) VALUES ($1,'Home','home')", [category]);
  for (const [index, status] of ['active', 'active', 'draft', 'archived'].entries()) {
    const productId = randomUUID(), variantId = randomUUID();
    await pool.query(`INSERT INTO products (id,category_id,slug,name,description,status) VALUES ($1,$2,$3,$3,'',$4)`, [productId, category, `product-${index}`, status]);
    await pool.query('INSERT INTO product_variants (id,product_id,sku,price_minor) VALUES ($1,$2,$3,100)', [variantId, productId, `SKU-${index}`]);
    await pool.query('INSERT INTO inventory (variant_id,quantity) VALUES ($1,$2)', [variantId, index === 0 ? 3 : 0]);
  }
  await t.test('dashboard defines periods and current catalog/attention totals correctly', async () => {
    for (const days of [7, 30, 90]) {
      const response = await staff.get(`/api/admin/dashboard?days=${days}`).expect(200);
      assert.match(response.headers['cache-control'], /no-store/);
      const { body } = response;
      assert.equal(body.orders.total, 3); assert.equal(body.orders.customers, 1);
      assert.equal(body.orders.readyToShip, 1); assert.equal(body.orders.shipped, 1);
      assert.equal(body.orders.awaitingPayment, 1);
      assert.equal(body.orders.refundsSubmittedMinor, 10000);
      assert.equal(body.payments.successfulPaymentsMinor, 30000); assert.equal(body.payments.needsReview, 1);
      assert.equal(body.orders.daily.length, days); assert.equal(body.orders.daily.reduce((sum, day) => sum + day.count, 0), 3);
      assert.equal(body.products.total, 4); assert.equal(body.products.active, 2); assert.equal(body.products.draft, 1);
      assert.equal(body.products.archived, 1); assert.equal(body.products.lowStock, 1); assert.equal(body.products.outOfStock, 1);
      assert.equal(body.products.stockAlerts.length, 2); assert.equal(body.products.stockAlerts[0].quantity, 0);
      assert.equal(body.period.timezone, 'Europe/Stockholm');
      assert.equal(new Intl.DateTimeFormat('sv-SE', { timeZone: body.period.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(body.period.startAt)), '00:00');
    }
  });
  await t.test('recent orders are capped and deterministic without affecting period counts', async () => {
    const added = [];
    try {
      for (let i = 0; i < 7; i += 1) added.push(await orderFixture('pending_payment', -1, 'declined'));
      const ids = added.map((item) => item.id);
      await pool.query("UPDATE orders SET created_at = now() + interval '1 day' WHERE id = ANY($1::uuid[])", [ids]);
      const { body } = await staff.get('/api/admin/dashboard?days=7').expect(200);
      assert.deepEqual(body.orders.recent.map((order) => order.id), [...ids].sort().reverse().slice(0, 5));
      assert.ok(body.orders.recent.every((order) => order.paymentStatus === 'declined'));
      assert.equal(body.orders.total, 3);
      assert.equal(body.orders.awaitingPayment, 8);
    } finally {
      await pool.query('DELETE FROM payments WHERE id = ANY($1::uuid[])', [added.map((item) => item.paymentId)]);
      await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [added.map((item) => item.id)]);
    }
  });
  await t.test('daily aggregation keeps Stockholm DST dates and inclusive period boundaries', async () => {
    const { readAdminOrderOverview } = await import('../modules/orders/admin-order.repository.js');
    const added = [];
    const dates = ['2026-03-28T22:59:59.999Z', '2026-03-28T23:00:00Z',
      '2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z', '2026-03-30T21:59:59Z', '2026-03-30T22:00:00Z'];
    try {
      for (const date of dates) {
        const order = await orderFixture('pending_payment', 0, 'declined'); added.push(order);
        await pool.query('UPDATE orders SET created_at = $2 WHERE id = $1', [order.id, date]);
      }
      const result = await readAdminOrderOverview({ startAt: '2026-03-28T23:00:00Z', endAt: '2026-03-30T21:59:59Z' });
      assert.equal(result.period_orders, 4);
      assert.equal(result.customers, 1);
      assert.deepEqual(result.daily, [{ date: '2026-03-29', count: 3 }, { date: '2026-03-30', count: 1 }]);
      assert.deepEqual(result.statuses, [{ status: 'pending_payment', count: 4 }]);
    } finally {
      await pool.query('DELETE FROM payments WHERE id = ANY($1::uuid[])', [added.map((item) => item.paymentId)]);
      await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [added.map((item) => item.id)]);
    }
  });
  await t.test('stock watch caps each group independently so low stock is never hidden', async () => {
    const { rows: [product] } = await pool.query("SELECT category_id FROM products WHERE status = 'active' LIMIT 1");
    const variants = [], products = [];
    try {
      for (let index = 0; index < 8; index += 1) {
        const id = randomUUID(); variants.push(id);
        const productId = randomUUID(); products.push(productId);
        await pool.query("INSERT INTO products (id,category_id,slug,name,description,status) VALUES ($1,$2,$3,'Group test','','active')", [productId, product.category_id, `group-${index}`]);
        await pool.query('INSERT INTO product_variants (id,product_id,sku,price_minor) VALUES ($1,$2,$3,100)', [id, productId, `GROUP-${index}`]);
        await pool.query('INSERT INTO inventory (variant_id,quantity) VALUES ($1,$2)', [id, index < 6 ? 0 : 2]);
      }
      const { body } = await staff.get('/api/admin/dashboard').expect(200);
      assert.equal(body.products.outOfStock, 7);
      assert.equal(body.products.lowStock, 3);
      assert.equal(body.products.stockAlerts.filter((item) => item.quantity === 0).length, 5);
      assert.equal(body.products.stockAlerts.filter((item) => item.quantity > 0).length, 3);
    } finally {
      await pool.query('DELETE FROM inventory WHERE variant_id = ANY($1::uuid[])', [variants]);
      await pool.query('DELETE FROM product_variants WHERE id = ANY($1::uuid[])', [variants]);
      await pool.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [products]);
    }
  });
  const url = `/api/admin/orders/${original.id}/shipment`;
  const edit = { carrier: 'DHL', trackingNumber: 'NEW-456', reason: 'Correct carrier and tracking number', expectedVersion: 1 };
  const key = randomUUID();
  await t.test('correction route enforces admin access, CSRF and validation', async () => {
    await request(app).patch(url).send(edit).expect(401);
    assert.equal((await mutate(customer, 'patch', url, edit)).status, 403);
    await staff.patch(url).send(edit).expect(403);
    assert.equal((await mutate(staff, 'patch', url, { ...edit, reason: '' })).status, 400);
    assert.equal((await mutate(staff, 'patch', `/api/admin/orders/${ready.id}/shipment`, edit)).status, 409);
    assert.equal((await mutate(staff, 'patch', `/api/admin/orders/${randomUUID()}/shipment`, edit)).status, 404);
  });
  await t.test('correction atomically records before/after values and preserves shipment metadata', async () => {
    const result = await mutate(staff, 'patch', url, edit, key);
    assert.equal(result.status, 200); assert.equal(result.body.order.shipment.version, 2);
    assert.equal(result.body.order.shipment.shippedAt, initial.order.shipment.shippedAt.toISOString());
    assert.equal(result.body.order.shipment.shippedBy, staffId); assert.equal(result.body.order.status, 'shipped');
    const detail = await staff.get(`/api/admin/orders/${original.id}`).expect(200);
    const [history] = detail.body.order.shipmentCorrections;
    assert.equal(history.previousTrackingNumber, 'OLD-123'); assert.equal(history.trackingNumber, 'NEW-456');
    assert.equal(history.reason, edit.reason); assert.equal(history.adminName, 'Admin Tester'); assert.equal(history.version, 2);
    const owned = await customer.get(`/api/orders/${original.id}`).expect(200);
    assert.equal(owned.body.order.shipment.trackingNumber, 'NEW-456');
    for (const field of ['version', 'shippedBy']) assert.equal(owned.body.order.shipment[field], undefined);
    assert.equal(owned.body.order.shipmentCorrections, undefined);
  });
  await t.test('stale edits and reused keys cannot overwrite; old retries cannot undo a later edit', async () => {
    const newer = { ...edit, trackingNumber: 'LATEST-789', expectedVersion: 2, reason: 'Second correction' };
    assert.equal((await mutate(second, 'patch', url, newer)).status, 200);
    const replay = await mutate(staff, 'patch', url, edit, key);
    assert.equal(replay.status, 200); assert.equal(replay.body.order.shipment.version, 3);
    assert.equal(replay.body.order.shipment.trackingNumber, newer.trackingNumber);
    assert.equal((await mutate(staff, 'patch', url, edit)).status, 409);
    assert.equal((await mutate(staff, 'patch', url, { ...edit, trackingNumber: 'WRONG' }, key)).status, 409);
    assert.equal((await mutate(staff, 'patch', url, { ...newer, expectedVersion: 3 })).status, 400);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM shipment_corrections')).rows[0].count, 2);
  });
  await t.test('concurrent edits have one winner and failed writes roll back without adding history', async () => {
    const options = { ...edit, expectedVersion: 3, requestId: randomUUID() };
    const results = await Promise.allSettled([
      correctAdminShipment(original.id, staffId, { ...options, trackingNumber: 'WIN-A' }),
      correctAdminShipment(original.id, secondId, { ...options, requestId: randomUUID(), trackingNumber: 'WIN-B' }),
    ]);
    assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(results.find((item) => item.status === 'rejected').reason.status, 409);
    await assert.rejects(correctAdminShipment(original.id, randomUUID(), { ...options, expectedVersion: 4, requestId: randomUUID(), trackingNumber: 'FAIL' }));
    const saved = await staff.get(`/api/admin/orders/${original.id}`).expect(200);
    assert.equal(saved.body.order.shipment.version, 4); assert.equal(saved.body.order.shipmentCorrections.length, 3);
    await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [original.id]);
    const delivered = await mutate(staff, 'patch', url, { ...edit, expectedVersion: 4, trackingNumber: 'DELIVERED-FIX' });
    assert.equal(delivered.status, 200); assert.equal(delivered.body.order.status, 'delivered');
    assert.equal(delivered.body.order.shipment.shippedBy, staffId);
  });
});
