import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';
import { lockCheckoutVariants, reserveStock } from '../modules/products/index.js';

test('stock reservation updates variants in sorted order without changing the input', async () => {
  const items = [
    { variantId: '00000000-0000-4000-8000-000000000002', quantity: 1 },
    { variantId: '00000000-0000-4000-8000-000000000001', quantity: 2 },
  ];
  const updatedIds = [];
  const client = { query: async (sql, params) => {
    updatedIds.push(params[0]);
    return { rowCount: 1 };
  } };
  await reserveStock(client, items);
  assert.deepEqual(updatedIds, [items[1].variantId, items[0].variantId]);
  assert.equal(items[0].variantId, '00000000-0000-4000-8000-000000000002');
});

test('stock reservation uses conditional updates in the caller transaction', async (t) => {
  const schema = `stock_reservation_test_${randomBytes(8).toString('hex')}`;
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
  const categoryId = randomUUID();
  await database.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  const items = [randomUUID(), randomUUID()].sort().map((variantId, index) => ({
    id: randomUUID(), variantId, name: `Cup ${index}`, quantity: 2,
  }));
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    for (const [index, item] of items.entries()) {
      const productId = randomUUID();
      await client.query(`INSERT INTO products (id, category_id, slug, name, description)
        VALUES ($1, $2, $3, $4, '')`, [productId, categoryId, `cup-${index}`, item.name]);
      await client.query(`INSERT INTO product_variants (id, product_id, sku, price_minor)
        VALUES ($1, $2, $3, 1250)`, [item.variantId, productId, `CUP-${index}`]);
      await client.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 3)', [item.variantId]);
    }
    await client.query('COMMIT');

    await t.test('successful reservation commits exact deductions and permits zero stock', async () => {
      await client.query('BEGIN');
      await lockCheckoutVariants(client, items.map((item) => item.variantId));
      await reserveStock(client, items.map((item) => ({ ...item, quantity: 3 })));
      assert.deepEqual((await client.query('SELECT quantity FROM inventory ORDER BY variant_id')).rows,
        [{ quantity: 0 }, { quantity: 0 }]);
      // The helper must not commit; another connection still sees the original stock.
      assert.deepEqual((await database.query('SELECT quantity FROM inventory ORDER BY variant_id')).rows,
        [{ quantity: 3 }, { quantity: 3 }]);
      await client.query('COMMIT');
      assert.deepEqual((await database.query('SELECT quantity FROM inventory ORDER BY variant_id')).rows,
        [{ quantity: 0 }, { quantity: 0 }]);
    });

    await database.query('UPDATE inventory SET quantity = 3');
    await t.test('insufficient stock returns the existing 409 shape and earlier deductions roll back', async () => {
      await client.query('BEGIN');
      await lockCheckoutVariants(client, items.map((item) => item.variantId));
      const failingItem = { ...items[1], quantity: 4 };
      await assert.rejects(reserveStock(client, [failingItem, items[0]]), (error) => {
        assert.equal(error.status, 409);
        assert.equal(error.message, 'Some items are no longer available in the requested quantity. Update your cart before continuing.');
        assert.deepEqual(error.details, { unavailableItems: [{ itemId: failingItem.id, name: failingItem.name }] });
        return true;
      });
      assert.deepEqual((await client.query('SELECT quantity FROM inventory ORDER BY variant_id')).rows,
        [{ quantity: 1 }, { quantity: 3 }]);
      await client.query('ROLLBACK');
      assert.deepEqual((await database.query('SELECT quantity FROM inventory ORDER BY variant_id')).rows,
        [{ quantity: 3 }, { quantity: 3 }]);
    });

    await t.test('missing inventory returns 409 without creating stock', async () => {
      await client.query('BEGIN');
      await assert.rejects(reserveStock(client, [{ ...items[0], variantId: randomUUID() }]), { status: 409 });
      await client.query('ROLLBACK');
      assert.equal((await database.query('SELECT count(*)::integer AS count FROM inventory')).rows[0].count, 2);
    });
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
