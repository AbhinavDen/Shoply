import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';

test('payment attempts enforce retry, amount and provider transaction constraints', async (t) => {
  const schema = `payments_schema_test_${randomBytes(8).toString('hex')}`;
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
  const userId = randomUUID();
  const orderIds = [randomUUID(), randomUUID()];
  await database.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
    VALUES ($1, 'Payment', 'Tester', '+46701234567', $2, 'test-only-hash')`, [userId, `${userId}@example.com`]);
  for (const orderId of orderIds) {
    await database.query(`INSERT INTO orders
      (id, user_id, subtotal_minor, delivery_minor, total_minor, delivery_address,
        idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, 100, 0, 100, '{}'::jsonb, $3, 'test-request-hash', now() + interval '15 minutes')`,
    [orderId, userId, randomUUID()]);
  }
  async function insertPayment(overrides = {}) {
    const payment = { id: randomUUID(), orderId: orderIds[0], key: randomUUID(), hash: 'test-request-hash',
      amount: 100, currency: 'SEK', status: 'declined', transactionId: null, ...overrides };
    const { rows } = await database.query(`INSERT INTO payments
      (id, order_id, idempotency_key, request_hash, amount_minor, currency, status, provider_transaction_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [payment.id, payment.orderId, payment.key, payment.hash, payment.amount, payment.currency, payment.status, payment.transactionId]);
    return rows[0];
  }

  await t.test('declined attempts remain as history and retry keys stay unique per order', async () => {
    const first = await insertPayment();
    await insertPayment();
    await assert.rejects(insertPayment({ key: first.idempotency_key }), { code: '23505' });
    await insertPayment({ orderId: orderIds[1], key: first.idempotency_key });
    assert.ok(first.created_at instanceof Date);
    assert.ok(first.updated_at instanceof Date);
    assert.equal(first.provider_transaction_id, null);
  });

  await t.test('every active or completed payment blocks a second charge attempt', async () => {
    for (const status of ['processing', 'unknown', 'succeeded', 'refund_required']) {
      const payment = await insertPayment({ status });
      await assert.rejects(insertPayment({ status: 'processing' }), { code: '23505' });
      // A different order can have its own active attempt.
      const other = await insertPayment({ orderId: orderIds[1], status: 'processing' });
      await database.query("UPDATE payments SET status = 'declined' WHERE id = ANY($1::uuid[])", [[payment.id, other.id]]);
    }
    const { rows: [payment] } = await database.query(`INSERT INTO payments
      (id, order_id, idempotency_key, request_hash, amount_minor, currency)
      VALUES ($1, $2, $3, 'test-request-hash', 100, 'SEK') RETURNING status`, [randomUUID(), orderIds[0], randomUUID()]);
    assert.equal(payment.status, 'processing');
    await database.query("UPDATE payments SET status = 'declined' WHERE order_id = $1", [orderIds[0]]);
  });

  await t.test('provider transaction IDs cannot be reused across orders', async () => {
    await insertPayment({ transactionId: 'sandbox-transaction-1' });
    await assert.rejects(insertPayment({ orderId: orderIds[1], transactionId: 'sandbox-transaction-1' }), { code: '23505' });
  });

  await t.test('invalid amounts, currencies, statuses and missing orders are rejected', async () => {
    for (const overrides of [{ amount: 0 }, { amount: -1 }, { currency: 'USD' },
      { status: 'invalid' }, { hash: ' ' }, { transactionId: '' }]) {
      await assert.rejects(insertPayment(overrides), { code: '23514' });
    }
    await assert.rejects(insertPayment({ orderId: randomUUID() }), { code: '23503' });
    await assert.rejects(database.query('DELETE FROM orders WHERE id = $1', [orderIds[0]]), { code: '23503' });
  });

  await t.test('rerunning migrations preserves payment history', async () => {
    const before = (await database.query('SELECT count(*) FROM payments')).rows[0].count;
    await migrate(database);
    assert.equal((await database.query('SELECT count(*) FROM payments')).rows[0].count, before);
  });
});
