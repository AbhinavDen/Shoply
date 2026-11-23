import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';
import { hashOrderRequest } from '../modules/orders/order.request.js';

test('order cancellation, payment and expiry preserve reservation consistency', async (t) => {
  const schema = `order_cancel_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  const { createOrder, cancelOrderAndRelease, markOrderPaid, expirePendingOrders } = await import('../modules/orders/order.service.js');
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const userId = randomUUID(), addressId = randomUUID(), cartId = randomUUID(), categoryId = randomUUID();
  await pool.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
    VALUES ($1, 'Order', 'Tester', '+46701234567', $2, 'test-only-hash')`, [userId, `${userId}@example.com`]);
  await pool.query(`INSERT INTO addresses
    (id, user_id, recipient_name, phone_number, address_line1, postal_code, city)
    VALUES ($1, $2, 'Order Tester', '+46701234567', 'Testgatan 1', '11122', 'Stockholm')`, [addressId, userId]);
  await pool.query('INSERT INTO carts (id, user_id) VALUES ($1, $2)', [cartId, userId]);
  await pool.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  const variantIds = [randomUUID(), randomUUID()].sort();
  for (const [index, variantId] of variantIds.entries()) {
    const productId = randomUUID();
    await pool.query(`INSERT INTO products (id, category_id, slug, name, description, status)
      VALUES ($1, $2, $3, 'Cup', '', 'active')`, [productId, categoryId, `cup-${index}`]);
    await pool.query(`INSERT INTO product_variants (id, product_id, sku, price_minor)
      VALUES ($1, $2, $3, 100)`, [variantId, productId, `CUP-${index}`]);
    await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 50)', [variantId]);
  }
  const stock = async () => (await pool.query('SELECT variant_id, quantity FROM inventory ORDER BY variant_id')).rows;
  async function pendingOrder() {
    for (const [index, variantId] of variantIds.entries()) {
      await pool.query(`INSERT INTO cart_items (id, cart_id, product_variant_id, quantity)
        VALUES ($1, $2, $3, $4)`, [randomUUID(), cartId, variantId, index + 2]);
    }
    const input = { addressId, expectedTotalMinor: 500 };
    return (await createOrder(userId, { ...input, idempotencyKey: randomUUID(), requestHash: hashOrderRequest(input) })).order;
  }
  const savedOrder = async (id) => (await pool.query('SELECT status, cancel_reason FROM orders WHERE id = $1', [id])).rows[0];

  await t.test('restores order snapshots even when the cart contains different quantities', async () => {
    const before = await stock();
    const order = await pendingOrder();
    await pool.query(`INSERT INTO cart_items (id, cart_id, product_variant_id, quantity)
      VALUES ($1, $2, $3, 7)`, [randomUUID(), cartId, variantIds[0]]);
    assert.deepEqual(await cancelOrderAndRelease(order.id, 'expired'), { cancelled: true });
    assert.deepEqual(await stock(), before);
    assert.deepEqual(await savedOrder(order.id), { status: 'cancelled', cancel_reason: 'expired' });
    const { rows: items } = await pool.query('SELECT quantity, cancelled_quantity FROM order_items WHERE order_id = $1', [order.id]);
    assert.ok(items.every((item) => item.cancelled_quantity === item.quantity));
    assert.equal((await pool.query('SELECT quantity FROM cart_items WHERE cart_id = $1', [cartId])).rows[0].quantity, 7);
    assert.deepEqual(await cancelOrderAndRelease(order.id, 'different reason'), { cancelled: false });
    assert.deepEqual(await stock(), before);
    assert.equal((await savedOrder(order.id)).cancel_reason, 'expired');
    await pool.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
  });

  await t.test('simultaneous cancellations restore stock only once', async () => {
    const before = await stock();
    const order = await pendingOrder();
    const results = await Promise.all([
      cancelOrderAndRelease(order.id, 'expired'), cancelOrderAndRelease(order.id, 'expired'),
    ]);
    assert.equal(results.filter((result) => result.cancelled).length, 1);
    assert.deepEqual(await stock(), before);
  });

  await t.test('paid and missing orders do not release inventory', async () => {
    const order = await pendingOrder();
    await pool.query("UPDATE orders SET status = 'paid' WHERE id = $1", [order.id]);
    const before = await stock();
    assert.deepEqual(await cancelOrderAndRelease(order.id, 'expired'), { cancelled: false });
    assert.deepEqual(await cancelOrderAndRelease(randomUUID(), 'expired'), { cancelled: false });
    assert.deepEqual(await stock(), before);
    assert.deepEqual(await savedOrder(order.id), { status: 'paid', cancel_reason: null });
  });

  await t.test('restoration failure rolls back the status, item flags and earlier stock increments', async () => {
    const order = await pendingOrder();
    const before = await stock();
    await pool.query(`CREATE FUNCTION reject_stock_restore() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.variant_id = '${variantIds[1]}'::uuid AND NEW.quantity > OLD.quantity THEN
          RAISE EXCEPTION 'Test restore failure';
        END IF;
        RETURN NEW;
      END $$`);
    await pool.query(`CREATE TRIGGER reject_stock_restore BEFORE UPDATE ON inventory
      FOR EACH ROW EXECUTE FUNCTION reject_stock_restore()`);
    try {
      await assert.rejects(cancelOrderAndRelease(order.id, 'expired'), { code: 'P0001' });
      assert.deepEqual(await stock(), before);
      assert.deepEqual(await savedOrder(order.id), { status: 'pending_payment', cancel_reason: null });
      const { rows } = await pool.query('SELECT cancelled_quantity FROM order_items WHERE order_id = $1', [order.id]);
      assert.ok(rows.every((item) => item.cancelled_quantity === 0));
    } finally {
      await pool.query('DROP TRIGGER reject_stock_restore ON inventory');
      await pool.query('DROP FUNCTION reject_stock_restore()');
    }
    assert.deepEqual(await cancelOrderAndRelease(order.id, 'expired'), { cancelled: true });
  });

  await t.test('missing variant references and inventory fail explicitly without cancelling the order', async () => {
    const order = await pendingOrder();
    await pool.query(`UPDATE order_items SET product_variant_id = NULL
      WHERE order_id = $1 AND product_variant_id = $2`, [order.id, variantIds[1]]);
    const before = await stock();
    await assert.rejects(cancelOrderAndRelease(order.id, 'expired'), { status: 409 });
    assert.deepEqual(await savedOrder(order.id), { status: 'pending_payment', cancel_reason: null });
    assert.deepEqual(await stock(), before);
    await pool.query(`UPDATE order_items SET product_variant_id = $2
      WHERE order_id = $1 AND product_variant_id IS NULL`, [order.id, variantIds[1]]);
    await pool.query('DELETE FROM inventory WHERE variant_id = $1', [variantIds[1]]);
    const missingStock = await stock();
    await assert.rejects(cancelOrderAndRelease(order.id, 'expired'), { status: 409 });
    assert.deepEqual(await savedOrder(order.id), { status: 'pending_payment', cancel_reason: null });
    assert.deepEqual(await stock(), missingStock);
    await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, $2)', [variantIds[1], before[1].quantity]);
    assert.deepEqual(await cancelOrderAndRelease(order.id, 'expired'), { cancelled: true });
  });

  await t.test('blank reasons are rejected', async () => {
    for (const reason of [undefined, null, '', ' ']) {
      await assert.rejects(cancelOrderAndRelease(randomUUID(), reason), { status: 400 });
    }
  });

  await t.test('verified payment marks an unexpired order paid without another stock deduction', async () => {
    const order = await pendingOrder();
    const before = await stock();
    assert.deepEqual(await markOrderPaid(order.id), { paid: true, alreadyPaid: false, refundRequired: false });
    assert.deepEqual(await markOrderPaid(order.id), { paid: true, alreadyPaid: true, refundRequired: false });
    assert.equal((await savedOrder(order.id)).status, 'paid');
    assert.deepEqual(await stock(), before);
    await pool.query("UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = $1", [order.id]);
    assert.deepEqual(await expirePendingOrders(), { checked: 0, cancelled: 0, failed: 0 });
    assert.deepEqual(await stock(), before);
    await assert.rejects(markOrderPaid(randomUUID()), { status: 404 });
  });

  await t.test('late payment requests refund review and expiry releases its reservation', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const before = await stock();
    const order = await pendingOrder();
    await pool.query("UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = $1", [order.id]);
    const refund = { paid: false, alreadyPaid: false, refundRequired: true };
    assert.deepEqual(await markOrderPaid(order.id), refund);
    assert.equal((await savedOrder(order.id)).status, 'pending_payment');
    assert.deepEqual(await expirePendingOrders(), { checked: 1, cancelled: 1, failed: 0 });
    assert.deepEqual(await stock(), before);
    assert.deepEqual(await savedOrder(order.id), { status: 'cancelled', cancel_reason: 'expired' });
    assert.deepEqual(await markOrderPaid(order.id), refund);
    assert.deepEqual(await stock(), before);
    assert.equal(log.mock.callCount(), 2);
    await pool.query("UPDATE orders SET status = 'expired' WHERE id = $1", [order.id]);
    assert.deepEqual(await markOrderPaid(order.id), refund);
  });

  await t.test('payment and cancellation racing on the same order have only one winner', async (t) => {
    t.mock.method(console, 'error', () => {});
    const before = await stock();
    const order = await pendingOrder();
    const reserved = await stock();
    const [payment, cancellation] = await Promise.all([
      markOrderPaid(order.id), cancelOrderAndRelease(order.id, 'customer'),
    ]);
    assert.notEqual(payment.paid, cancellation.cancelled);
    assert.equal((await savedOrder(order.id)).status, payment.paid ? 'paid' : 'cancelled');
    assert.deepEqual(await stock(), payment.paid ? reserved : before);
    assert.equal(payment.refundRequired, cancellation.cancelled);
  });

  await t.test('expiry skips live orders and processes at most 50 overdue orders per sweep', async () => {
    await pool.query('UPDATE inventory SET quantity = 500');
    const live = await pendingOrder();
    const beforeExpiredOrders = await stock();
    const expiredIds = [];
    for (let index = 0; index < 51; index += 1) expiredIds.push((await pendingOrder()).id);
    await pool.query("UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])", [expiredIds]);
    assert.deepEqual(await expirePendingOrders(), { checked: 50, cancelled: 50, failed: 0 });
    assert.deepEqual(await expirePendingOrders(), { checked: 1, cancelled: 1, failed: 0 });
    assert.deepEqual(await expirePendingOrders(), { checked: 0, cancelled: 0, failed: 0 });
    assert.deepEqual(await stock(), beforeExpiredOrders);
    assert.equal((await savedOrder(live.id)).status, 'pending_payment');
    await cancelOrderAndRelease(live.id, 'test cleanup');
  });

  await t.test('one failed expiry does not prevent the next order from releasing stock', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const broken = await pendingOrder();
    const valid = await pendingOrder();
    await pool.query(`UPDATE orders SET expires_at = '2000-01-01T00:00:00Z'
      WHERE id = ANY($1::uuid[])`, [[broken.id, valid.id]]);
    await pool.query(`UPDATE order_items SET product_variant_id = NULL
      WHERE order_id = $1 AND product_variant_id = $2`, [broken.id, variantIds[1]]);
    assert.deepEqual(await expirePendingOrders(), { checked: 2, cancelled: 1, failed: 1 });
    assert.equal((await savedOrder(broken.id)).status, 'pending_payment');
    assert.equal((await savedOrder(valid.id)).status, 'cancelled');
    assert.equal(log.mock.callCount(), 1);
    await pool.query(`UPDATE order_items SET product_variant_id = $2
      WHERE order_id = $1 AND product_variant_id IS NULL`, [broken.id, variantIds[1]]);
    await cancelOrderAndRelease(broken.id, 'test cleanup');
  });

  await t.test('scheduler prevents overlap and shutdown waits for an active sweep', async (t) => {
    const { startOrderExpiryScheduler } = await import('../modules/orders/order.scheduler.js');
    const { orderExpiryIntervalMs } = await import('../modules/orders/order.constants.js');
    t.mock.timers.enable({ apis: ['setInterval'] });
    let finishQuery;
    const query = t.mock.method(pool, 'query', () => new Promise((resolve) => { finishQuery = resolve; }));
    const stop = startOrderExpiryScheduler();
    try {
      assert.equal(query.mock.callCount(), 0);
      t.mock.timers.tick(orderExpiryIntervalMs);
      assert.equal(query.mock.callCount(), 1);
      t.mock.timers.tick(orderExpiryIntervalMs * 3);
      assert.equal(query.mock.callCount(), 1);
      let stopped = false;
      const stopping = stop().then(() => { stopped = true; });
      await Promise.resolve();
      assert.equal(stopped, false);
      finishQuery({ rows: [] });
      await stopping;
      assert.equal(stopped, true);
      t.mock.timers.tick(orderExpiryIntervalMs);
      assert.equal(query.mock.callCount(), 1);
    } finally {
      finishQuery?.({ rows: [] });
      await stop();
    }
  });

  await t.test('scheduler logs a failed sweep and runs again on the next interval', async (t) => {
    const { startOrderExpiryScheduler } = await import('../modules/orders/order.scheduler.js');
    const { orderExpiryIntervalMs } = await import('../modules/orders/order.constants.js');
    t.mock.timers.enable({ apis: ['setInterval'] });
    const log = t.mock.method(console, 'error', () => {});
    let attempts = 0;
    t.mock.method(pool, 'query', async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('Test database failure');
      return { rows: [] };
    });
    const stop = startOrderExpiryScheduler();
    try {
      t.mock.timers.tick(orderExpiryIntervalMs);
      await new Promise(setImmediate);
      assert.equal(log.mock.callCount(), 1);
      t.mock.timers.tick(orderExpiryIntervalMs);
      await stop();
      assert.equal(attempts, 2);
    } finally {
      await stop();
    }
  });
});
