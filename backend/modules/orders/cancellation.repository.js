import { randomUUID } from 'node:crypto';
import { pool } from '../../db/db.js';

export async function hasBlockingCancellation(client, orderId) {
  const { rows } = await client.query(`SELECT EXISTS (
    SELECT 1 FROM order_cancellations WHERE order_id = $1 AND status <> 'failed'
  ) AS blocked`, [orderId]);
  return rows[0].blocked;
}

export async function findCancellation(orderId, client = pool) {
  const { rows } = await client.query('SELECT * FROM order_cancellations WHERE order_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [orderId]);
  return rows[0];
}

export async function createCancellation(client, order, payment) {
  const { rows } = await client.query(`INSERT INTO order_cancellations
    (id, order_id, payment_id, amount_minor, currency)
    VALUES ($1, $2, $3, $4, $5) RETURNING *`,
  [randomUUID(), order.id, payment.id, payment.amount_minor, payment.currency]);
  return rows[0];
}

// Persist uncertainty BEFORE dispatch. Exactly one caller wins this transition.
export async function claimDispatch(id, action) {
  const { rowCount } = await pool.query(`UPDATE order_cancellations
    SET status = 'unknown', action = $2, updated_at = now()
    WHERE id = $1 AND status = 'requested'`, [id, action]);
  return rowCount > 0;
}

export async function recordOutcome(id, outcome) {
  await pool.query(`UPDATE order_cancellations SET status = $2,
    provider_reversal_id = $3, provider_status = $4, updated_at = now()
    WHERE id = $1 AND status = 'unknown'`,
  [id, outcome.accepted ? 'accepted' : 'failed', outcome.providerId || null, outcome.providerStatus || null]);
}

export async function completeCancellation(client, orderId) {
  await client.query(`UPDATE order_cancellations SET status = 'completed', updated_at = now()
    WHERE order_id = $1 AND status = 'accepted'`, [orderId]);
}

export async function cancelPaidOrder(client, orderId) {
  await client.query(`UPDATE orders SET status = 'cancelled', cancel_reason = 'customer_requested', updated_at = now()
    WHERE id = $1 AND status IN ('paid', 'confirmed')`, [orderId]);
}
