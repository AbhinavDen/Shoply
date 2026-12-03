import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';
import { emailQueue } from '../shared/queues/email.queue.js';
import { validateCreateOrder } from '../modules/orders/order.validation.js';
import { hashOrderRequest } from '../modules/orders/order.request.js';
import { setTimeout as delay } from 'node:timers/promises';

test('order input normalizes address IDs and validates expected totals without accepting ownership', () => {
  const addressId = randomUUID();
  const idempotencyKey = randomUUID();
  for (const expectedTotalMinor of [0, 34995, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(validateCreateOrder({ addressId: addressId.toUpperCase(), expectedTotalMinor }, idempotencyKey.toUpperCase()), { addressId, expectedTotalMinor, idempotencyKey });
  }
  for (const body of [undefined, null, [], {}, { addressId },
    { addressId: 'invalid', expectedTotalMinor: 100 },
    ...[-1, 1.5, '100', null, Number.MAX_SAFE_INTEGER + 1].map((expectedTotalMinor) => ({ addressId, expectedTotalMinor })),
    { addressId, expectedTotalMinor: 100, userId: randomUUID() },
    { addressId, expectedTotalMinor: 100, idempotencyKey }]) {
    assert.throws(() => validateCreateOrder(body, idempotencyKey), (error) => {
      assert.equal(error.status, 400);
      assert.ok(Object.keys(error.fields).length > 0);
      return true;
    });
  }
});

test('order input rejects missing and malformed idempotency keys', () => {
  const body = { addressId: randomUUID(), expectedTotalMinor: 100 };
  for (const key of [undefined, null, '', ' ', 'invalid', 123, ` ${randomUUID()}`, `${randomUUID()}, ${randomUUID()}`]) {
    assert.throws(() => validateCreateOrder(body, key), (error) => {
      assert.equal(error.status, 400);
      assert.ok(error.fields.idempotencyKey);
      return true;
    });
  }
});

test('orders endpoint validates checkout and creates orders atomically', async (t) => {
  const schema = `orders_test_${randomBytes(8).toString('hex')}`;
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
  const committedNotifications = [];
  const enqueue = t.mock.method(emailQueue, 'add', async (name, data) => {
    if (name === 'order-confirmation-email') {
      const saved = await pool.query('SELECT total_minor FROM orders WHERE id = $1', [data.orderId]);
      committedNotifications.push({ data, totalMinor: saved.rows[0]?.total_minor });
    }
    return { id: 'test-notification' };
  });
  t.beforeEach(() => { enqueue.mock.resetCalls(); committedNotifications.length = 0; });
  const { default: app } = await import('../app.js');
  const customer = request.agent(app);
  const other = request.agent(app);
  async function post(agent, path, body, idempotencyKey = randomUUID()) {
    const csrf = await agent.get('/api/auth/csrf').expect(200);
    const submission = agent.post(path).set('Origin', env.appOrigin)
      .set('X-CSRF-Token', csrf.body.csrfToken);
    if (path === '/api/orders' && idempotencyKey !== null) submission.set('Idempotency-Key', idempotencyKey);
    return submission.send(body);
  }
  const addressIds = [];
  const userIds = [];
  for (const [index, agent] of [customer, other].entries()) {
    const registered = await post(agent, '/api/auth/register', {
      firstName: 'Order', lastName: 'Tester', phoneNumber: '0701234567',
      email: `orders${index}@example.com`, password: 'a secure order test passphrase',
    });
    assert.equal(registered.status, 201);
    userIds.push(registered.body.user.id);
    const addressId = randomUUID();
    addressIds.push(addressId);
    await pool.query(`INSERT INTO addresses
      (id, user_id, recipient_name, phone_number, address_line1, postal_code, city)
      VALUES ($1, $2, 'Order Tester', '+46701234567', 'Testgatan 1', '11122', 'Stockholm')`,
    [addressId, registered.body.user.id]);
  }
  const body = { addressId: addressIds[0], expectedTotalMinor: 34995 };

  await t.test('authentication and mutation protections', async () => {
    await request(app).post('/api/orders').send(body).expect(401);
    await customer.post('/api/orders').set('Origin', env.appOrigin).send(body).expect(403);
    const csrf = await customer.get('/api/auth/csrf').expect(200);
    await customer.post('/api/orders').set('Origin', 'https://foreign.example')
      .set('X-CSRF-Token', csrf.body.csrfToken).send(body).expect(403);
    await customer.post('/api/orders').set('Origin', env.appOrigin)
      .set('X-CSRF-Token', 'invalid').send(body).expect(403);
    await customer.post('/api/orders').set('Origin', env.appOrigin)
      .set('X-CSRF-Token', csrf.body.csrfToken).type('form').send(body).expect(403);
  });

  await t.test('invalid input and client-supplied user IDs are rejected', async () => {
    for (const input of [{ addressId: body.addressId }, { ...body, expectedTotalMinor: -1 },
      { ...body, addressId: 'invalid' }, { ...body, userId: randomUUID() }]) {
      const result = await post(customer, '/api/orders', input);
      assert.equal(result.status, 400);
      assert.ok(result.body.fields);
    }
  });

  await t.test('missing, malformed and combined idempotency headers return 400 before address lookup', async () => {
    for (const key of [null, '', 'not-a-uuid', `${randomUUID()}, ${randomUUID()}`]) {
      const result = await post(customer, '/api/orders', { ...body, addressId: randomUUID() }, key);
      assert.equal(result.status, 400);
      assert.ok(result.body.fields.idempotencyKey);
    }
  });

  await t.test('missing and foreign addresses return identical responses', async () => {
    const missing = await post(customer, '/api/orders', { ...body, addressId: randomUUID() });
    const foreign = await post(customer, '/api/orders', { ...body, addressId: addressIds[1] });
    assert.equal(missing.status, 404);
    assert.equal(foreign.status, 404);
    assert.deepEqual(missing.body, { message: 'Delivery address not found.' });
    assert.deepEqual(foreign.body, missing.body);
  });

  await t.test('owned addresses with empty carts return 400', async () => {
    const result = await post(customer, '/api/orders', body);
    assert.equal(result.status, 400);
    assert.deepEqual(result.body, { message: 'Your cart is empty.' });
  });

  const categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  await pool.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  await pool.query("INSERT INTO products (id, category_id, slug, name, description, status) VALUES ($1, $2, 'cup', 'Cup', '', 'active')", [productId, categoryId]);
  await pool.query("INSERT INTO product_variants (id, product_id, sku, price_minor) VALUES ($1, $2, 'CUP', 34995)", [variantId, productId]);
  await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 1)', [variantId]);
  const itemIds = [];
  for (const userId of userIds) {
    const cartId = randomUUID(), itemId = randomUUID();
    itemIds.push(itemId);
    await pool.query('INSERT INTO carts (id, user_id) VALUES ($1, $2)', [cartId, userId]);
    await pool.query('INSERT INTO cart_items (id, cart_id, product_variant_id, quantity) VALUES ($1, $2, $3, 1)', [itemId, cartId, variantId]);
  }

  await t.test('inactive products, inactive variants and insufficient stock identify the unavailable cart item', async () => {
    for (const scenario of ['product', 'variant', 'out-of-stock', 'quantity']) {
      await pool.query("UPDATE products SET status = $1 WHERE id = $2", [scenario === 'product' ? 'archived' : 'active', productId]);
      await pool.query('UPDATE product_variants SET active = $1 WHERE id = $2', [scenario !== 'variant', variantId]);
      await pool.query('UPDATE inventory SET quantity = $1 WHERE variant_id = $2', [scenario === 'out-of-stock' ? 0 : 1, variantId]);
      await pool.query('UPDATE cart_items SET quantity = $1 WHERE id = $2', [scenario === 'quantity' ? 2 : 1, itemIds[0]]);
      const result = await post(customer, '/api/orders', body);
      assert.equal(result.status, 409, scenario);
      assert.deepEqual(result.body, {
        message: 'Some items are no longer available in the requested quantity. Update your cart before continuing.',
        details: { unavailableItems: [{ itemId: itemIds[0], name: 'Cup' }] },
      });
    }
    await pool.query('UPDATE cart_items SET quantity = 1 WHERE id = $1', [itemIds[0]]);
  });

  await t.test('current catalog prices are compared with the expected total in both directions', async () => {
    for (const price of [34994, 34996]) {
      await pool.query('UPDATE product_variants SET price_minor = $1 WHERE id = $2', [price, variantId]);
      const result = await post(customer, '/api/orders', body);
      assert.equal(result.status, 409);
      assert.deepEqual(result.body, {
        message: 'Your checkout total has changed. Review your checkout before continuing.',
        details: { currency: 'SEK', subtotalMinor: price, deliveryMinor: 0, totalMinor: price },
      });
    }
    await pool.query('UPDATE product_variants SET price_minor = 34995 WHERE id = $1', [variantId]);
  });

  await t.test('a user cannot use another customer’s cart even with the matching expected total', async () => {
    await pool.query('UPDATE cart_items SET quantity = 2 WHERE id = $1', [itemIds[1]]);
    await pool.query('UPDATE inventory SET quantity = 2 WHERE variant_id = $1', [variantId]);
    const result = await post(other, '/api/orders', { ...body, addressId: addressIds[1] });
    assert.equal(result.status, 409);
    assert.equal(result.body.details.totalMinor, 69990);
    await pool.query('UPDATE cart_items SET quantity = 1 WHERE id = $1', [itemIds[1]]);
    await pool.query('UPDATE inventory SET quantity = 1 WHERE variant_id = $1', [variantId]);
  });

  await t.test('failure clearing the cart rolls back orders, snapshots and reserved stock', async () => {
    const cartBefore = (await pool.query('SELECT * FROM cart_items ORDER BY id')).rows;
    const stockBefore = (await pool.query('SELECT * FROM inventory')).rows;
    await pool.query(`CREATE FUNCTION reject_cart_clear() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Test cart clear failure'; END $$`);
    await pool.query(`CREATE TRIGGER reject_cart_clear BEFORE DELETE ON cart_items
      FOR EACH ROW EXECUTE FUNCTION reject_cart_clear()`);
    try {
      const result = await post(customer, '/api/orders', body);
      assert.equal(result.status, 500);
    } finally {
      await pool.query('DROP TRIGGER reject_cart_clear ON cart_items');
      await pool.query('DROP FUNCTION reject_cart_clear()');
    }
    assert.equal((await pool.query('SELECT count(*) FROM orders')).rows[0].count, '0');
    assert.equal((await pool.query('SELECT count(*) FROM order_items')).rows[0].count, '0');
    assert.deepEqual((await pool.query('SELECT * FROM cart_items ORDER BY id')).rows, cartBefore);
    assert.deepEqual((await pool.query('SELECT * FROM inventory')).rows, stockBefore);
    assert.equal(enqueue.mock.callCount(), 0);
  });

  await t.test('valid checkout saves snapshots, reserves stock, clears only its cart and replays safely', async () => {
    const key = randomUUID();
    const startedAt = Date.now();
    const result = await post(customer, '/api/orders', { ...body, addressId: addressIds[0].toUpperCase() }, key.toUpperCase());
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    const { order } = result.body;
    assert.equal(order.status, 'pending_payment');
    assert.equal(order.currency, 'SEK');
    assert.equal(order.subtotalMinor, 34995);
    assert.equal(order.deliveryMinor, 0);
    assert.equal(order.totalMinor, 34995);
    assert.equal(committedNotifications.length, 1);
    assert.equal(committedNotifications[0].totalMinor, order.totalMinor);
    assert.equal(committedNotifications[0].data.orderId, order.id);
    assert.equal(committedNotifications[0].data.currency, 'SEK');
    assert.deepEqual(committedNotifications[0].data.items, [{ name: 'Cup', quantity: 1, unitPriceMinor: 34995 }]);
    assert.equal(order.deliveryAddress.addressLine1, 'Testgatan 1');
    const { orderReservationMinutes } = await import('../modules/orders/order.constants.js');
    const expiry = Date.parse(order.expiresAt);
    assert.ok(expiry >= startedAt + orderReservationMinutes * 60 * 1000);
    assert.ok(expiry <= Date.now() + orderReservationMinutes * 60 * 1000);
    assert.equal(order.items.length, 1);
    assert.deepEqual(order.items[0], {
      id: order.items[0].id, variantId, name: 'Cup', sku: 'CUP', options: {},
      quantity: 1, cancelledQuantity: 0, unitPriceMinor: 34995,
    });
    assert.equal('requestHash' in order, false);
    assert.equal('idempotencyKey' in order, false);
    assert.equal((await pool.query('SELECT product_id FROM order_items WHERE id = $1', [order.items[0].id])).rows[0].product_id, productId);
    assert.equal((await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity, 0);
    assert.deepEqual((await pool.query('SELECT id FROM cart_items')).rows, [{ id: itemIds[1] }]);
    const replay = await post(customer, '/api/orders', body, key);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, result.body);
    assert.equal(enqueue.mock.callCount(), 1);
    assert.equal((await pool.query('SELECT count(*) FROM orders')).rows[0].count, '1');
    assert.equal((await pool.query('SELECT count(*) FROM order_items')).rows[0].count, '1');
    assert.equal((await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity, 0);

    // Restore fixtures for the existing lock and replay scenarios below.
    await pool.query('DELETE FROM orders WHERE id = $1', [order.id]);
    await pool.query('UPDATE inventory SET quantity = 1 WHERE variant_id = $1', [variantId]);
    await pool.query(`INSERT INTO cart_items (id, cart_id, product_variant_id, quantity)
      SELECT $1, id, $2, 1 FROM carts WHERE user_id = $3`, [itemIds[0], variantId, userIds[0]]);
  });

  await t.test('notification queue failure does not undo a committed order', async (t) => {
    t.mock.method(emailQueue, 'add', async () => { throw new Error('Test Redis failure'); });
    const log = t.mock.method(console, 'error', () => {});
    const result = await post(customer, '/api/orders', body);
    assert.equal(result.status, 200);
    const orderId = result.body.order.id;
    assert.equal((await pool.query('SELECT status FROM orders WHERE id = $1', [orderId])).rows[0].status, 'pending_payment');
    assert.equal((await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity, 0);
    assert.deepEqual(log.mock.calls.at(-1).arguments, ['Notification could not be queued.']);
    // Restore the same fixtures used by the following lock scenarios.
    await pool.query('DELETE FROM orders WHERE id = $1', [orderId]);
    await pool.query('UPDATE inventory SET quantity = 1 WHERE variant_id = $1', [variantId]);
    await pool.query(`INSERT INTO cart_items (id, cart_id, product_variant_id, quantity)
      SELECT $1, id, $2, 1 FROM carts WHERE user_id = $3`, [itemIds[0], variantId, userIds[0]]);
  });

  async function waitForBlocked(pid) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const { rows } = await pool.query(`SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid))
      ) AS blocked`, [pid]);
      if (rows[0].blocked) return;
      await delay(10);
    }
    assert.fail('Expected the order request to wait for a database row lock.');
  }

  await t.test('after waiting for the cart lock, idempotency is checked again before validation', async () => {
    for (const matching of [true, false]) {
      const blocker = await pool.connect();
      const key = randomUUID(), savedOrderId = randomUUID();
      const retryBody = { ...body, addressId: randomUUID() };
      let pending;
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM carts WHERE user_id = $1 FOR UPDATE', [userIds[0]]);
        const pid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        pending = post(customer, '/api/orders', retryBody, key);
        await waitForBlocked(pid);
        await blocker.query(`INSERT INTO orders
          (id, user_id, subtotal_minor, delivery_minor, total_minor, delivery_address,
            idempotency_key, request_hash, expires_at)
          VALUES ($1, $2, 34995, 0, 34995, '{}'::jsonb, $3, $4, now() + interval '30 minutes')`,
        [savedOrderId, userIds[0], key, hashOrderRequest({ ...retryBody, expectedTotalMinor: matching ? 34995 : 35000 })]);
        await blocker.query('COMMIT');
        const result = await pending;
        assert.equal(result.status, matching ? 200 : 409);
        if (matching) assert.equal(result.body.order.id, savedOrderId);
        else assert.equal(result.body.message, 'This idempotency key was already used for a different request.');
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
        if (pending) await pending;
        await pool.query('DELETE FROM orders WHERE id = $1', [savedOrderId]);
      }
    }
  });

  await t.test('checkout locks cart and address and rechecks stock after a catalog writer commits', async () => {
    const blocker = await pool.connect();
    const probe = await pool.connect();
    let pending;
    try {
      await blocker.query('BEGIN');
      // Catalog writers lock the parent first, as required by the inventory trigger.
      await blocker.query('SELECT id FROM products WHERE id = $1 FOR UPDATE', [productId]);
      await blocker.query('UPDATE inventory SET quantity = 0 WHERE variant_id = $1', [variantId]);
      const pid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      pending = post(customer, '/api/orders', body);
      await waitForBlocked(pid);
      for (const [sql, id] of [
        ['SELECT id FROM carts WHERE user_id = $1 FOR UPDATE NOWAIT', userIds[0]],
        ['SELECT id FROM addresses WHERE id = $1 FOR UPDATE NOWAIT', addressIds[0]],
        ['SELECT id FROM products WHERE id = $1 FOR UPDATE NOWAIT', productId],
      ]) {
        await probe.query('BEGIN');
        await assert.rejects(probe.query(sql, [id]), { code: '55P03' });
        await probe.query('ROLLBACK');
      }
      await blocker.query('COMMIT');
      const result = await pending;
      assert.equal(result.status, 409);
      assert.deepEqual(result.body.details.unavailableItems, [{ itemId: itemIds[0], name: 'Cup' }]);
      // Rollback must have released all checkout locks.
      await probe.query('BEGIN');
      await probe.query('SELECT id FROM carts WHERE user_id = $1 FOR UPDATE NOWAIT', [userIds[0]]);
      await probe.query('SELECT variant_id FROM inventory WHERE variant_id = $1 FOR UPDATE NOWAIT', [variantId]);
      await probe.query('ROLLBACK');
    } finally {
      await blocker.query('ROLLBACK');
      await probe.query('ROLLBACK');
      blocker.release();
      probe.release();
      if (pending) await pending;
      await pool.query('UPDATE inventory SET quantity = 1 WHERE variant_id = $1', [variantId]);
    }
  });

  await t.test('checkout cart reads hold product, variant and inventory locks until rollback', async () => {
    const { lockCartForCheckout, getCartForCheckout } = await import('../modules/cart/index.js');
    const holder = await pool.connect();
    const probe = await pool.connect();
    try {
      await holder.query('BEGIN');
      await lockCartForCheckout(holder, userIds[0]);
      const cart = await getCartForCheckout(holder, userIds[0]);
      assert.equal(cart.items[0].available, true);
      for (const [sql, id] of [
        ['SELECT id FROM products WHERE id = $1 FOR UPDATE NOWAIT', productId],
        ['SELECT id FROM product_variants WHERE id = $1 FOR UPDATE NOWAIT', variantId],
        ['SELECT variant_id FROM inventory WHERE variant_id = $1 FOR UPDATE NOWAIT', variantId],
      ]) {
        await probe.query('BEGIN');
        await assert.rejects(probe.query(sql, [id]), { code: '55P03' });
        await probe.query('ROLLBACK');
      }
      await holder.query('ROLLBACK');
      await probe.query('BEGIN');
      await probe.query('SELECT id FROM products WHERE id = $1 FOR UPDATE NOWAIT', [productId]);
      await probe.query('SELECT id FROM product_variants WHERE id = $1 FOR UPDATE NOWAIT', [variantId]);
      await probe.query('SELECT variant_id FROM inventory WHERE variant_id = $1 FOR UPDATE NOWAIT', [variantId]);
    } finally {
      await holder.query('ROLLBACK');
      await probe.query('ROLLBACK');
      holder.release();
      probe.release();
    }
  });

  const replayKey = randomUUID();
  const replayBody = { addressId: randomUUID(), expectedTotalMinor: 34995 };
  const orderId = randomUUID(), orderItemId = randomUUID();
  const deliveryAddress = { recipientName: 'Original Shopper', addressLine1: 'Original street 1', city: 'Stockholm', postalCode: '11122', countryCode: 'SE' };
  const createdAt = '2026-01-01T10:00:00.000Z';
  const expiresAt = '2026-01-01T10:30:00.000Z';
  await pool.query(`INSERT INTO orders
    (id, user_id, subtotal_minor, delivery_minor, total_minor, delivery_address,
      idempotency_key, request_hash, expires_at, created_at, updated_at)
    VALUES ($1, $2, 34995, 0, 34995, $3, $4, $5, $6, $7, $7)`,
  [orderId, userIds[0], deliveryAddress, replayKey, hashOrderRequest(replayBody), expiresAt, createdAt]);
  await pool.query(`INSERT INTO order_items
    (id, order_id, product_variant_id, product_name, sku, options, quantity, unit_price_minor)
    VALUES ($1, $2, $3, 'Original cup', 'ORIGINAL-CUP', $4, 1, 34995)`,
  [orderItemId, orderId, variantId, { Color: 'White' }]);

  await t.test('matching retries recover snapshots before checking missing addresses, empty carts or current stock', async () => {
    await pool.query('DELETE FROM cart_items');
    await pool.query('UPDATE inventory SET quantity = 0 WHERE variant_id = $1', [variantId]);
    const result = await post(customer, '/api/orders', { ...replayBody, addressId: replayBody.addressId.toUpperCase() }, replayKey.toUpperCase());
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.deepEqual(result.body, { order: {
      id: orderId, status: 'pending_payment', currency: 'SEK',
      subtotalMinor: 34995, deliveryMinor: 0, totalMinor: 34995, deliveryAddress,
      expiresAt, createdAt, updatedAt: createdAt, shipment: null,
      items: [{ id: orderItemId, variantId, name: 'Original cup', sku: 'ORIGINAL-CUP',
        options: { Color: 'White' }, quantity: 1, cancelledQuantity: 0, unitPriceMinor: 34995 }],
    } });
    assert.equal((await pool.query('SELECT count(*) FROM orders')).rows[0].count, '1');
    assert.equal((await pool.query('SELECT count(*) FROM order_items')).rows[0].count, '1');
    assert.equal((await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity, 0);
  });

  await t.test('reusing a key with a changed address or total returns 409 before current validations', async () => {
    for (const input of [{ ...replayBody, addressId: randomUUID() }, { ...replayBody, expectedTotalMinor: 35000 }]) {
      const result = await post(customer, '/api/orders', input, replayKey);
      assert.equal(result.status, 409);
      assert.deepEqual(result.body, { message: 'This idempotency key was already used for a different request.' });
    }
  });

  await t.test('another user cannot replay or conflict with the owner’s key', async () => {
    const result = await post(other, '/api/orders', replayBody, replayKey);
    assert.equal(result.status, 404);
    assert.deepEqual(result.body, { message: 'Delivery address not found.' });
  });

  await t.test('a new key follows normal address and cart validation', async () => {
    const missing = await post(customer, '/api/orders', replayBody);
    assert.equal(missing.status, 404);
    const empty = await post(customer, '/api/orders', body);
    assert.equal(empty.status, 400);
    assert.deepEqual(empty.body, { message: 'Your cart is empty.' });
  });

  await t.test('rollback failure preserves the original error and discards the connection', async (t) => {
    const { createOrder } = await import('../modules/orders/order.service.js');
    const originalError = new Error('Test connection failure');
    const rollbackError = new Error('Test rollback failure');
    let releasedWith;
    const statements = [];
    const client = {
      query: async (sql) => {
        statements.push(sql);
        throw sql === 'ROLLBACK' ? rollbackError : originalError;
      },
      release: (error) => { releasedWith = error; },
    };
    const connect = pool.connect.bind(pool);
    t.mock.method(pool, 'connect', (...args) => {
      // pool.query uses callback checkout for the initial idempotency lookup.
      if (args.length > 0) return connect(...args);
      return Promise.resolve(client);
    });
    await assert.rejects(createOrder(userIds[0], {
      ...body, idempotencyKey: randomUUID(), requestHash: hashOrderRequest(body),
    }), (error) => error === originalError);
    assert.deepEqual(statements, ['BEGIN', 'ROLLBACK']);
    assert.equal(releasedWith, rollbackError);
  });

  await t.test('order history is owned, searchable, date-filtered and paginated without exposing internal fields', async () => {
    await request(app).get('/api/orders').expect(401);
    const result = await customer.get('/api/orders?period=all').expect(200);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.body.pagination.total, 1);
    assert.equal(result.body.orders[0].id, orderId);
    assert.equal(result.body.orders[0].items[0].name, 'Original cup');
    assert.equal(result.body.orders[0].totalMinor, 34995);
    assert.equal('requestHash' in result.body.orders[0], false);
    assert.equal('request_hash' in result.body.orders[0], false);
    assert.equal('user_id' in result.body.orders[0], false);
    assert.equal('idempotency_key' in result.body.orders[0], false);
    assert.equal((await other.get('/api/orders?period=all').expect(200)).body.pagination.total, 0);
    assert.equal((await customer.get('/api/orders?period=all&q=Original').expect(200)).body.pagination.total, 1);
    assert.equal((await customer.get('/api/orders?period=all&q=%25').expect(200)).body.pagination.total, 0);
    assert.equal((await customer.get(`/api/orders?period=all&q=${orderId}`).expect(200)).body.pagination.total, 1);
    assert.equal((await customer.get('/api/orders?period=all&tab=unsent').expect(200)).body.pagination.total, 1);
    await pool.query("UPDATE orders SET status = 'delivered', created_at = now() - interval '1 year' WHERE id = $1", [orderId]);
    assert.equal((await customer.get('/api/orders?period=all&tab=unsent').expect(200)).body.pagination.total, 0);
    assert.equal((await customer.get('/api/orders?period=3').expect(200)).body.pagination.total, 0);
    for (const query of ['page=0', 'page=1.2', 'period=invalid', 'tab=invalid', 'userId=other']) {
      await customer.get(`/api/orders?${query}`).expect(400);
    }
    for (let index = 0; index < 21; index += 1) {
      await pool.query(`INSERT INTO orders (id, user_id, subtotal_minor, delivery_minor, total_minor,
        delivery_address, idempotency_key, request_hash, expires_at)
        VALUES ($1, $2, 100, 0, 100, '{}'::jsonb, $3, 'history-test', now() + interval '15 minutes')`,
      [randomUUID(), userIds[0], randomUUID()]);
    }
    const first = (await customer.get('/api/orders?period=all').expect(200)).body;
    const second = (await customer.get('/api/orders?period=all&page=2').expect(200)).body;
    assert.equal(first.orders.length, 20);
    assert.equal(first.pagination.total, 22);
    assert.equal(second.orders.length, 2);
    assert.equal(second.pagination.totalPages, 2);
    assert.ok(second.orders.every((order) => !first.orders.some((previous) => previous.id === order.id)));
  });
});
