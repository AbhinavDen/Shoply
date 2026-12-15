import { randomUUID } from 'node:crypto';
import { pool } from '../../db/db.js';

export async function findPaymentById(id) {
  const { rows } = await pool.query('SELECT * FROM payments WHERE id = $1', [id]);
  return rows[0];
}

export async function readPaymentOverview({ startAt, endAt }) {
  const { rows: [data] } = await pool.query(`SELECT
    (SELECT COALESCE(sum(amount_minor), 0)::bigint FROM payments
      WHERE status = 'succeeded' AND created_at >= $1 AND created_at <= $2) AS gross,
    (SELECT count(DISTINCT order_id)::integer FROM payments
      WHERE status IN ('unknown', 'refund_required')) AS needs_review`, [startAt, endAt]);
  return data;
}

export async function findAttempt(orderId, key, database = pool) {
  const { rows } = await database.query(`SELECT * FROM payments
    WHERE order_id = $1 AND idempotency_key = $2`, [orderId, key]);
  return rows[0];
}

export async function latestAttempt(orderId, database = pool) {
  const { rows } = await database.query(`SELECT * FROM payments WHERE order_id = $1
    ORDER BY created_at DESC, id DESC LIMIT 1`, [orderId]);
  return rows[0];
}

export async function activeAttempt(client, orderId) {
  const { rows } = await client.query(`SELECT * FROM payments WHERE order_id = $1
    AND status <> 'declined' LIMIT 1`, [orderId]);
  return rows[0];
}

export async function insertAttempt(client, order, key, hash) {
  const { rows } = await client.query(`INSERT INTO payments
    (id, order_id, idempotency_key, request_hash, amount_minor, currency)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
  [randomUUID(), order.id, key, hash, order.total_minor, order.currency]);
  return rows[0];
}

export async function updateAttempt(client, id, status, transaction, failureCode = null) {
  const { rows } = await client.query(`UPDATE payments SET status = $2,
    provider_transaction_id = COALESCE($3, provider_transaction_id),
    provider_status = COALESCE($4, provider_status), failure_code = $5, updated_at = now()
    WHERE id = $1 AND status IN ('processing', 'unknown') RETURNING *`,
  [id, status, transaction?.id || null, transaction?.status || null, failureCode]);
  return rows[0];
}
