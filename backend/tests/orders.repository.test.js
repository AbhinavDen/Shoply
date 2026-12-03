import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';
import { insertOrder, insertOrderItems } from '../modules/orders/order.repository.js';
import { clearCart, lockCartForCheckout } from '../modules/cart/index.js';

test('order writes and cart clearing share the caller transaction', async (t) => {
  const schema = `order_repository_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  const database = new pg.Pool({ ...env.db, options: `-c search_path=${schema}` });
  const { migrate } = await import('../db/migrate.js');
  const { pool } = await import('../db/db.js');
  t.after(async () => {
    await database.end();
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  await migrate(database);

  const userId = randomUUID(), otherUserId = randomUUID();
  for (const id of [userId, otherUserId]) {
    await database.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
      VALUES ($1, 'Order', 'Tester', '+46701234567', $2, 'test-only-hash')`, [id, `${id}@example.com`]);
  }
  const categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  await database.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  const setup = await database.connect();
  try {
    await setup.query('BEGIN');
    await setup.query(`INSERT INTO products (id, category_id, slug, name, description)
      VALUES ($1, $2, 'cup', 'Cup', '')`, [productId, categoryId]);
    await setup.query(`INSERT INTO product_variants (id, product_id, sku, price_minor)
      VALUES ($1, $2, 'CUP', 1250)`, [variantId, productId]);
    await setup.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 10)', [variantId]);
    await setup.query('COMMIT');
  } finally {
    await setup.query('ROLLBACK');
    setup.release();
  }
  for (const id of [userId, otherUserId]) {
    const cartId = randomUUID();
    await database.query('INSERT INTO carts (id, user_id) VALUES ($1, $2)', [cartId, id]);
    await database.query(`INSERT INTO cart_items (id, cart_id, product_variant_id, quantity)
      VALUES ($1, $2, $3, 2)`, [randomUUID(), cartId, variantId]);
  }
  const input = {
    currency: 'SEK', subtotalMinor: 2500, deliveryMinor: 0, totalMinor: 2500,
    deliveryAddress: { recipientName: "O'Connor", city: 'Stockholm' },
    idempotencyKey: randomUUID(), requestHash: 'test-request-hash',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  };
  const item = { productId, variantId, name: "Original O'Connor cup", sku: 'CUP',
    options: 'Color: White', quantity: 2, priceMinor: 1250 };

  for (const finish of ['ROLLBACK', 'COMMIT']) {
    await t.test(`${finish.toLowerCase()} applies to order, items and cart together`, async () => {
      const client = await database.connect();
      let order;
      try {
        await client.query('BEGIN');
        await lockCartForCheckout(client, userId);
        order = await insertOrder(client, userId, input);
        const [saved] = await insertOrderItems(client, order.id, [item]);
        assert.equal(order.status, 'pending_payment');
        assert.deepEqual(order.delivery_address, input.deliveryAddress);
        assert.deepEqual(order.expires_at, input.expiresAt);
        assert.equal(order.total_minor, 2500);
        assert.equal(order.idempotency_key, input.idempotencyKey);
        assert.equal(order.request_hash, input.requestHash);
        assert.equal(saved.product_id, productId);
        assert.equal(saved.product_variant_id, variantId);
        assert.equal(saved.product_name, item.name);
        assert.equal(saved.sku, item.sku);
        assert.deepEqual(saved.options, { description: item.options });
        assert.equal(saved.quantity, 2);
        assert.equal(saved.unit_price_minor, 1250);
        assert.equal(saved.cancelled_quantity, 0);
        assert.deepEqual(await insertOrderItems(client, order.id, []), []);
        await clearCart(client, userId);
        assert.equal((await client.query(`SELECT ci.id FROM cart_items ci JOIN carts c ON c.id = ci.cart_id
          WHERE c.user_id = $1`, [userId])).rowCount, 0);
        assert.equal((await database.query('SELECT id FROM orders WHERE id = $1', [order.id])).rowCount, 0);
        await client.query(finish);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
      const committed = finish === 'COMMIT';
      assert.equal((await database.query('SELECT id FROM orders WHERE id = $1', [order.id])).rowCount, committed ? 1 : 0);
      assert.equal((await database.query('SELECT id FROM order_items WHERE order_id = $1', [order.id])).rowCount, committed ? 1 : 0);
      const { rows: carts } = await database.query(`SELECT c.user_id, count(ci.id)::integer AS items
        FROM carts c LEFT JOIN cart_items ci ON ci.cart_id = c.id GROUP BY c.user_id`);
      assert.equal(carts.find((cart) => cart.user_id === userId).items, committed ? 0 : 1);
      assert.equal(carts.find((cart) => cart.user_id === otherUserId).items, 1);
      assert.equal((await database.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity, 10);
    });
  }
});
