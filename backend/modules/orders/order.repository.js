import { randomUUID } from 'node:crypto';
import { query } from '../../db/db.js';

export async function findReviewPurchase(userId, productId) {
  const { rows } = await query(`SELECT oi.id FROM order_items oi JOIN orders o ON o.id=oi.order_id
    WHERE o.user_id=$1 AND oi.product_id=$2 AND o.status='delivered'
      AND oi.quantity > oi.cancelled_quantity ORDER BY o.created_at, oi.id LIMIT 1`, [userId, productId]);
  return rows[0] || null;
}

export async function readOrderEmailRecipient(client, userId) {
  const { rows: [user] } = await client.query('SELECT email FROM users WHERE id = $1', [userId]);
  return user.email;
}

export async function insertOrder(client, userId, input) {
  const { currency, subtotalMinor, deliveryMinor, totalMinor, deliveryAddress,
    idempotencyKey, requestHash, expiresAt } = input;
  const { rows } = await client.query(`INSERT INTO orders
    (id, user_id, status, currency, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at)
    VALUES ($1, $2, 'pending_payment', $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
    RETURNING *`, [randomUUID(), userId, currency, subtotalMinor, deliveryMinor, totalMinor,
    JSON.stringify(deliveryAddress), idempotencyKey, requestHash, expiresAt]);
  return rows[0];
}

export async function insertOrderItems(client, orderId, items) {
  const saved = [];
  for (const item of items) {
    // Cart options are display text; preserve that text in the JSON snapshot.
    const options = item.options ? { description: item.options } : {};
    const { rows } = await client.query(`INSERT INTO order_items
      (id, order_id, product_id, product_variant_id, product_name, sku, options, quantity, unit_price_minor)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
      RETURNING *`, [randomUUID(), orderId, item.productId, item.variantId, item.name, item.sku,
      JSON.stringify(options), item.quantity, item.priceMinor]);
    saved.push(rows[0]);
  }
  return saved;
}

export async function findOrderByIdempotencyKey(userId, idempotencyKey, run = query) {
  const { rows } = await run(`
    SELECT id, status, currency, subtotal_minor, delivery_minor, total_minor,
      delivery_address, request_hash, expires_at, created_at, updated_at,
      shipping_carrier, tracking_number, shipped_at, delivered_at
    FROM orders WHERE user_id = $1 AND idempotency_key = $2`, [userId, idempotencyKey]);
  return rows[0];
}

export async function readOrderItems(orderId, run = query) {
  const { rows } = await run(`
    SELECT id, product_id, product_variant_id, product_name, sku, options, quantity,
      cancelled_quantity, unit_price_minor
    FROM order_items WHERE order_id = $1 ORDER BY id`, [orderId]);
  return rows;
}

export async function cancelPendingOrder(client, orderId, reason) {
  const { rows } = await client.query(`UPDATE orders
    SET status = 'cancelled', cancel_reason = $2, updated_at = now()
    WHERE id = $1 AND status = 'pending_payment' RETURNING id`, [orderId, reason]);
  return rows[0];
}

export async function lockOwnedOrderForCancellation(client, userId, orderId) {
  const { rows } = await client.query(
    'SELECT id, status, total_minor, currency FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE',
    [orderId, userId],
  );
  return rows[0];
}

export async function markOrderItemsCancelled(client, orderId) {
  await client.query(`UPDATE order_items SET cancelled_quantity = quantity
    WHERE order_id = $1`, [orderId]);
}

export async function lockOrderForPayment(client, orderId) {
  const { rows } = await client.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  return rows[0];
}

export async function findOwnedOrder(userId, orderId, database = { query }) {
  const { rows } = await database.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [orderId, userId]);
  return rows[0];
}

export async function lockOwnedOrderForPayment(client, userId, orderId) {
  const { rows } = await client.query(`SELECT *
    FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`, [orderId, userId]);
  if (rows[0]) {
    // Evaluate expiry after any wait for the row lock.
    const { rows: expiry } = await client.query('SELECT expires_at > clock_timestamp() AS unexpired FROM orders WHERE id = $1', [orderId]);
    rows[0].unexpired = expiry[0].unexpired;
  }
  return rows[0];
}

export async function markPendingOrderPaid(client, orderId) {
  const { rows } = await client.query(`UPDATE orders SET status = 'paid', updated_at = now()
    WHERE id = $1 AND status = 'pending_payment' AND expires_at > clock_timestamp()
    RETURNING id`, [orderId]);
  return rows[0];
}

export async function findExpiredPendingOrders() {
  const { rows } = await query(`SELECT id FROM orders
    WHERE status = 'pending_payment' AND expires_at <= now()
    ORDER BY expires_at, id LIMIT 50`);
  return rows;
}

export async function listOrders(userId, { q, period, tab, page }) {
  const term = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const { rows } = await query(`WITH matching AS (
    SELECT id, status, currency, subtotal_minor, delivery_minor, total_minor,
      delivery_address, created_at, expires_at, shipping_carrier, tracking_number, shipped_at, delivered_at FROM orders o
    WHERE user_id = $1
      AND ($2::integer IS NULL OR created_at >= now() - make_interval(months => $2::integer))
      AND ($3 = 'all' OR status IN ('pending_payment', 'paid', 'confirmed'))
      AND ($4 = '%%' OR id::text ILIKE $4 OR EXISTS (
        SELECT 1 FROM order_items WHERE order_id = o.id AND product_name ILIKE $4))
  ), page_rows AS (
    SELECT m.*, COALESCE((SELECT json_agg(oi ORDER BY oi.id) FROM order_items oi
      WHERE oi.order_id = m.id), '[]'::json) AS items
    FROM matching m ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET $5
  ) SELECT (SELECT count(*)::integer FROM matching) AS total,
    COALESCE((SELECT json_agg(page_rows ORDER BY created_at DESC, id DESC) FROM page_rows), '[]'::json) AS orders`,
  [userId, period === 'all' ? null : Number(period), tab, term, (page - 1) * 20]);
  return rows[0];
}
