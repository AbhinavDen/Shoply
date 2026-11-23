import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';

test('order reservation migration supports paid orders and cancellation reasons', async (t) => {
  const schema = `order_reservations_test_${randomBytes(8).toString('hex')}`;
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

  const userId = randomUUID(), orderId = randomUUID();
  await database.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
    VALUES ($1, 'Order', 'Tester', '+46701234567', $2, 'test-only-hash')`, [userId, `${userId}@example.com`]);
  const { rows: [order] } = await database.query(`INSERT INTO orders
    (id, user_id, subtotal_minor, delivery_minor, total_minor, delivery_address,
      idempotency_key, request_hash, expires_at)
    VALUES ($1, $2, 100, 0, 100, '{}'::jsonb, $3, 'test-request-hash', now() + interval '15 minutes')
    RETURNING status, cancel_reason, expires_at`, [orderId, userId, randomUUID()]);
  assert.equal(order.status, 'pending_payment');
  assert.equal(order.cancel_reason, null);
  assert.ok(order.expires_at instanceof Date);

  for (const status of ['paid', 'confirmed', 'shipped', 'delivered', 'cancelled', 'expired']) {
    await database.query('UPDATE orders SET status = $1 WHERE id = $2', [status, orderId]);
  }
  await assert.rejects(database.query("UPDATE orders SET status = 'invalid' WHERE id = $1", [orderId]), { code: '23514' });
  await database.query("UPDATE orders SET status = 'cancelled', cancel_reason = 'expired' WHERE id = $1", [orderId]);

  await migrate(database);
  const { rows: [saved] } = await database.query('SELECT status, cancel_reason FROM orders WHERE id = $1', [orderId]);
  assert.deepEqual(saved, { status: 'cancelled', cancel_reason: 'expired' });
  const { rows: [index] } = await database.query(`SELECT indexdef FROM pg_indexes
    WHERE schemaname = $1 AND indexname = 'orders_pending_expiry_idx'`, [schema]);
  assert.match(index.indexdef, /expires_at/);
  assert.match(index.indexdef, /pending_payment/);
  const { rows: [constraint] } = await database.query(`SELECT pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid = 'inventory'::regclass AND conname = 'inventory_quantity_check'`);
  assert.match(constraint.definition, /quantity >= 0/);
});
