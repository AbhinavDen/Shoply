import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { hashOrderRequest } from '../modules/orders/order.request.js';

test('customers cancel only their unpaid orders and restore inventory exactly once', async (t) => {
  const schema = `customer_cancel_${randomBytes(8).toString('hex')}`;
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
  const { default: app } = await import('../app.js');
  const { createOrder, cancelOwnedOrder, markOrderPaid } = await import('../modules/orders/order.service.js');
  const { register } = await import('../modules/auth/auth.service.js');
  const owner = await register({ firstName: 'Cancel', lastName: 'Tester', phoneNumber: '+46701234567',
    email: 'cancel@example.com', password: 'a long cancellation testing password' });
  const userId = owner.user.id;
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const auth = (req) => req.set('Cookie', `shoply_session=${owner.token}`);
  const cancel = (id, body = {}) => auth(agent.post(`/api/orders/${id}/cancel`))
    .set('Origin', env.appOrigin).set('X-CSRF-Token', csrf).send(body);
  const read = (id) => auth(agent.get(`/api/orders/${id}`));
  const addressId = randomUUID(), cartId = randomUUID(), categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  await pool.query(`INSERT INTO addresses (id, user_id, recipient_name, phone_number, address_line1, postal_code, city)
    VALUES ($1, $2, 'Cancel Tester', '+46701234567', 'Testgatan 1', '11122', 'Stockholm')`, [addressId, userId]);
  await pool.query('INSERT INTO carts (id, user_id) VALUES ($1, $2)', [cartId, userId]);
  await pool.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  await pool.query("INSERT INTO products (id, category_id, slug, name, description, status) VALUES ($1, $2, 'cup', 'Cup', '', 'active')", [productId, categoryId]);
  await pool.query("INSERT INTO product_variants (id, product_id, sku, price_minor) VALUES ($1, $2, 'CUP', 100)", [variantId, productId]);
  await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 100)', [variantId]);
  const stock = async () => (await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity;
  async function order() {
    await pool.query('INSERT INTO cart_items (id, cart_id, product_variant_id, quantity) VALUES ($1, $2, $3, 2)', [randomUUID(), cartId, variantId]);
    const input = { addressId, expectedTotalMinor: 200 };
    return (await createOrder(userId, { ...input, idempotencyKey: randomUUID(), requestHash: hashOrderRequest(input) })).order;
  }
  const saved = async (id) => (await pool.query('SELECT status, cancel_reason FROM orders WHERE id = $1', [id])).rows[0];
  async function payment(client, orderId, status) {
    await client.query(`INSERT INTO payments (id, order_id, idempotency_key, request_hash, amount_minor, currency, status)
      VALUES ($1, $2, $3, $4, 200, 'SEK', $5)`, [randomUUID(), orderId, randomUUID(), 'a'.repeat(64), status]);
  }

  await t.test('authentication, CSRF, strict JSON and UUID validation protect the routes', async () => {
    const id = (await order()).id;
    await request(app).post(`/api/orders/${id}/cancel`).send({}).expect(401);
    await request(app).get(`/api/orders/${id}`).expect(401);
    await auth(agent.post(`/api/orders/${id}/cancel`)).send({}).expect(403);
    await cancel('invalid').expect(400);
    await read('invalid').expect(400);
    for (const body of [{ userId }, { status: 'cancelled' }, { reason: 'customer' }, []]) await cancel(id, body).expect(400);
    assert.equal((await saved(id)).status, 'pending_payment');
  });
  await t.test('missing and foreign orders return identical 404s for reads and cancellation', async () => {
    const id = (await order()).id;
    const other = await register({ firstName: 'Other', lastName: 'Tester', phoneNumber: '+46701234567', email: 'other-cancel@example.com', password: 'another long testing password' });
    await pool.query('UPDATE orders SET user_id = $1 WHERE id = $2', [other.user.id, id]);
    assert.deepEqual((await cancel(id).expect(404)).body, (await cancel(randomUUID()).expect(404)).body);
    assert.deepEqual((await read(id).expect(404)).body, (await read(randomUUID()).expect(404)).body);
  });
  await t.test('success and concurrent repeats restore stock once and remain readable', async () => {
    const before = await stock();
    const id = (await order()).id;
    const results = await Promise.all([cancel(id), cancel(id)]);
    assert.deepEqual(results.map((result) => result.status), [200, 200]);
    assert.equal(await stock(), before);
    assert.deepEqual(await saved(id), { status: 'cancelled', cancel_reason: 'customer_requested' });
    const items = (await pool.query('SELECT quantity, cancelled_quantity FROM order_items WHERE order_id = $1', [id])).rows;
    assert.ok(items.every((item) => item.quantity === item.cancelled_quantity));
    assert.equal((await read(id).expect(200)).body.order.status, 'cancelled');
    await cancel(id).expect(200);
    assert.equal(await stock(), before);
  });
  await t.test('paid orders without a confirmed charge and fulfilled orders cannot be cancelled', async () => {
    for (const status of ['paid', 'confirmed', 'shipped', 'delivered']) {
      const id = (await order()).id;
      await pool.query('UPDATE orders SET status = $2 WHERE id = $1', [id, status]);
      const before = await stock();
      await cancel(id).expect(409);
      assert.equal(await stock(), before);
      assert.equal((await saved(id)).status, status);
    }
  });
  await t.test('processing, unknown and accepted payment attempts block cancellation; declines allow it', async () => {
    for (const status of ['processing', 'unknown', 'succeeded', 'refund_required', 'declined']) {
      const id = (await order()).id;
      await payment(pool, id, status);
      await cancel(id).expect(status === 'declined' ? 200 : 409);
    }
  });
  await t.test('payment initiation holding the order lock cannot race past cancellation checks', async () => {
    const id = (await order()).id;
    const client = await pool.connect();
    let pending;
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [id]);
      pending = cancelOwnedOrder(userId, id);
      const rejected = assert.rejects(pending, { status: 409 });
      await payment(client, id, 'processing');
      await client.query('COMMIT');
      await rejected;
      assert.equal((await saved(id)).status, 'pending_payment');
    } finally {
      await client.query('ROLLBACK');
      client.release();
      if (pending) await pending.catch(() => {});
    }
  });
  await t.test('cancellation versus successful payment permits only one state transition', async () => {
    const id = (await order()).id;
    const before = await stock();
    const results = await Promise.allSettled([cancelOwnedOrder(userId, id), markOrderPaid(id)]);
    const state = (await saved(id)).status;
    assert.ok(['paid', 'cancelled'].includes(state));
    assert.equal(await stock(), state === 'cancelled' ? before + 2 : before);
    if (state === 'paid') assert.equal(results[0].status, 'rejected');
  });
  await t.test('restoration failure rolls back order status and item flags', async () => {
    const id = (await order()).id;
    const before = await stock();
    await pool.query(`CREATE FUNCTION reject_cancel_restore() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.quantity > OLD.quantity THEN RAISE EXCEPTION 'Test restoration failure'; END IF; RETURN NEW; END $$`);
    await pool.query('CREATE TRIGGER reject_cancel_restore BEFORE UPDATE ON inventory FOR EACH ROW EXECUTE FUNCTION reject_cancel_restore()');
    t.mock.method(console, 'error', () => {});
    try {
      await cancel(id).expect(500);
      assert.equal((await saved(id)).status, 'pending_payment');
      assert.equal(await stock(), before);
      assert.equal((await pool.query('SELECT cancelled_quantity FROM order_items WHERE order_id = $1', [id])).rows[0].cancelled_quantity, 0);
    } finally {
      await pool.query('DROP TRIGGER reject_cancel_restore ON inventory');
      await pool.query('DROP FUNCTION reject_cancel_restore()');
    }
  });
});
