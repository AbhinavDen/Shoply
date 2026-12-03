import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { env } from '../config/env.js';
import { readOrderItems } from '../modules/orders/order.repository.js';

test('order product migration backfills surviving variants and preserves product links after variant deletion', async (t) => {
  const schema = `order_products_test_${randomBytes(8).toString('hex')}`;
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

  // Build the previous schema so the migration runs against real historical rows.
  const directory = new URL('../migrations/', import.meta.url);
  const previous = (await readdir(directory)).filter((file) => file.endsWith('.sql')
    && file < '016_order_item_products.sql').sort();
  const client = await database.connect();
  const userId = randomUUID(), categoryId = randomUUID(), productId = randomUUID();
  const variantId = randomUUID(), orderId = randomUUID();
  const linkedItemId = randomUUID(), orphanItemId = randomUUID();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE TABLE schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const file of previous) {
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
    await client.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
      VALUES ($1, 'Order', 'Tester', '', $2, 'test-only-hash')`, [userId, `${userId}@example.com`]);
    await client.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
    await client.query(`INSERT INTO products (id, category_id, slug, name, description)
      VALUES ($1, $2, 'cup', 'Cup', '')`, [productId, categoryId]);
    await client.query(`INSERT INTO product_variants (id, product_id, sku, price_minor)
      VALUES ($1, $2, 'CUP', 100)`, [variantId, productId]);
    await client.query(`INSERT INTO orders (id, user_id, subtotal_minor, delivery_minor,
      total_minor, delivery_address, idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, 200, 0, 200, '{}'::jsonb, $3, 'test-request-hash', now() + interval '15 minutes')`,
    [orderId, userId, randomUUID()]);
    // Both names match deliberately: a name is not evidence for linking an orphan.
    for (const [id, variant] of [[linkedItemId, variantId], [orphanItemId, null]]) {
      await client.query(`INSERT INTO order_items (id, order_id, product_variant_id,
        product_name, sku, quantity, unit_price_minor)
        VALUES ($1, $2, $3, 'Cup', 'CUP', 1, 100)`, [id, orderId, variant]);
    }
    await client.query('COMMIT');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }

  await migrate(database);
  const run = database.query.bind(database);
  const items = await readOrderItems(orderId, run);
  assert.equal(items.find((item) => item.id === linkedItemId).product_id, productId);
  assert.equal(items.find((item) => item.id === orphanItemId).product_id, null);

  await assert.rejects(database.query('UPDATE order_items SET product_id = $1 WHERE id = $2',
    [randomUUID(), linkedItemId]), { code: '23503' });
  await database.query('DELETE FROM product_variants WHERE id = $1', [variantId]);
  const [linked] = (await readOrderItems(orderId, run)).filter((item) => item.id === linkedItemId);
  assert.equal(linked.product_variant_id, null);
  assert.equal(linked.product_id, productId);
  assert.equal(linked.product_name, 'Cup');
  assert.equal(linked.unit_price_minor, 100);

  // With the variant gone, the order's product foreign key still blocks deletion.
  await assert.rejects(database.query('DELETE FROM products WHERE id = $1', [productId]), { code: '23001' });
  await database.query("UPDATE products SET status = 'archived' WHERE id = $1", [productId]);
  await migrate(database);
  assert.equal((await readOrderItems(orderId, run)).find((item) => item.id === linkedItemId).product_id, productId);
  const { rows: [index] } = await database.query(`SELECT indexdef FROM pg_indexes
    WHERE schemaname = $1 AND indexname = 'order_items_product_idx'`, [schema]);
  assert.match(index.indexdef, /product_id/);
});
