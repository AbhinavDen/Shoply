import { query } from '../../db/db.js';

export async function readUserOrderOverview(userId, database) {
  const { rows: [summary] } = await database.query(`SELECT
    (SELECT count(*)::int FROM orders WHERE user_id = $1) AS "orderCount",
    EXISTS(SELECT 1 FROM orders WHERE shipped_by = $1) OR
      EXISTS(SELECT 1 FROM shipment_corrections WHERE changed_by = $1) OR
      EXISTS(SELECT 1 FROM orders WHERE delivered_by = $1) AS "hasShipmentHistory"`, [userId]);
  const { rows: orders } = await database.query(`SELECT id, status, total_minor AS "totalMinor", currency, created_at AS "createdAt"
    FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 10`, [userId]);
  return { ...summary, orders };
}

// Keep payment semantics identical in filters, lists and recent dashboard orders.
const paymentStatusSql = `CASE WHEN reversal.status = 'completed' THEN
  CASE WHEN reversal.action = 'refund' THEN 'refunded' ELSE 'voided' END
  ELSE COALESCE(payment.status, 'not_recorded') END`;
const paymentJoins = `LEFT JOIN LATERAL (SELECT status FROM payments WHERE order_id = o.id
    ORDER BY created_at DESC, id DESC LIMIT 1) payment ON true
  LEFT JOIN LATERAL (SELECT status, action FROM order_cancellations WHERE order_id = o.id
    ORDER BY created_at DESC, id DESC LIMIT 1) reversal ON true`;

// Only safe display fields leave this query: no credentials or provider tokens.
const summarySql = `SELECT o.id, o.status, o.currency, o.total_minor, o.created_at,
  u.id AS customer_id, u.first_name, u.last_name, u.email,
  COALESCE((SELECT sum(quantity)::integer FROM order_items WHERE order_id = o.id), 0) AS item_count,
  ${paymentStatusSql} AS payment_status
  FROM orders o JOIN users u ON u.id = o.user_id ${paymentJoins}`;

export async function listRecentAdminOrders() {
  const { rows } = await query(`${summarySql} ORDER BY o.created_at DESC, o.id DESC LIMIT 5`);
  return rows;
}

export async function listAdminOrders({ q, status, paymentStatus, page }) {
  const search = q.replace(/^#(?=[\da-f-]+$)/i, '');
  const term = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const filterPayment = paymentStatus !== 'all';
  // Count/filter lightweight rows first; enrich only the requested page.
  // NOT MATERIALIZED lets the count and page use their own index plans.
  const { rows } = await query(`WITH matching AS NOT MATERIALIZED (
    SELECT o.id, o.created_at FROM orders o
    ${search ? 'JOIN users u ON u.id = o.user_id' : ''}
    ${filterPayment ? paymentJoins : ''}
    WHERE ${search ? "(o.id::text ILIKE $1 OR concat_ws(' ', u.first_name, u.last_name) ILIKE $1 OR u.email ILIKE $1)" : "$1 = '%%'"}
      AND ($2 = 'all' OR o.status = $2)
      AND ${filterPayment ? `${paymentStatusSql} = $3` : "$3 = 'all'"}
  ), page_rows AS MATERIALIZED (
    SELECT * FROM matching ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET $4
  ) SELECT (SELECT count(*)::integer FROM matching) AS total,
    COALESCE((SELECT json_agg(details ORDER BY created_at DESC, id DESC)
      FROM (${summarySql} JOIN page_rows page ON page.id = o.id) details), '[]'::json) AS orders`,
  [term, status, paymentStatus, (page - 1) * 20]);
  return rows[0];
}

export async function findAdminOrder(orderId) {
  const { rows } = await query(`SELECT summary.*, o.subtotal_minor, o.delivery_minor,
    o.delivery_address, o.updated_at, o.shipping_carrier, o.tracking_number,
    o.shipped_at, o.shipped_by, o.shipment_version, o.delivered_at, o.delivered_by FROM (${summarySql}) summary
    JOIN orders o ON o.id = summary.id WHERE summary.id = $1`, [orderId]);
  return rows[0];
}

export async function readAdminPaymentHistory(orderId) {
  const { rows } = await query(`SELECT id, status, amount_minor, currency, created_at, updated_at
    FROM payments WHERE order_id = $1 ORDER BY created_at DESC, id DESC`, [orderId]);
  return rows;
}

export async function readAdminReversals(orderId) {
  const { rows } = await query(`SELECT id, action, status, amount_minor, currency, created_at, updated_at
    FROM order_cancellations WHERE order_id = $1 ORDER BY created_at DESC, id DESC`, [orderId]);
  return rows;
}

export async function lockOrderForShipment(client, orderId) {
  const { rows } = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  return rows[0];
}

export async function saveOrderShipment(client, orderId, adminId, { carrier, trackingNumber }) {
  const { rows } = await client.query(`UPDATE orders SET status = 'shipped',
    shipping_carrier = $2, tracking_number = $3, shipped_at = now(), shipped_by = $4,
    shipment_version = 1, updated_at = now() WHERE id = $1 AND status IN ('paid', 'confirmed') RETURNING *`,
  [orderId, carrier, trackingNumber, adminId]);
  return rows[0];
}

export async function saveOrderDelivery(client, orderId, adminId) {
  const { rows } = await client.query(`UPDATE orders SET status = 'delivered',
    delivered_at = clock_timestamp(), delivered_by = $2, updated_at = clock_timestamp()
    WHERE id = $1 AND status = 'shipped' AND shipped_at IS NOT NULL RETURNING *`, [orderId, adminId]);
  return rows[0];
}

export async function findShipmentCorrection(client, orderId, requestId) {
  const { rows } = await client.query('SELECT * FROM shipment_corrections WHERE order_id = $1 AND request_id = $2', [orderId, requestId]);
  return rows[0];
}

export async function insertShipmentCorrection(client, id, order, adminId, input) {
  await client.query(`INSERT INTO shipment_corrections (id, order_id, request_id,
    previous_carrier, previous_tracking_number, new_carrier, new_tracking_number,
    previous_version, new_version, reason, changed_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8 + 1,$9,$10)`,
  [id, order.id, input.requestId, order.shipping_carrier, order.tracking_number,
    input.carrier, input.trackingNumber, order.shipment_version, input.reason, adminId]);
}

export async function updateOrderShipment(client, orderId, input) {
  const { rows } = await client.query(`UPDATE orders SET shipping_carrier = $2,
    tracking_number = $3, shipment_version = shipment_version + 1, updated_at = clock_timestamp()
    WHERE id = $1 RETURNING *`, [orderId, input.carrier, input.trackingNumber]);
  return rows[0];
}

export async function readShipmentCorrections(orderId) {
  const { rows } = await query(`SELECT c.id, c.previous_carrier, c.previous_tracking_number,
    c.new_carrier, c.new_tracking_number, c.previous_version, c.new_version, c.reason,
    c.changed_by, c.created_at, concat_ws(' ', u.first_name, u.last_name) AS admin_name
    FROM shipment_corrections c JOIN users u ON u.id = c.changed_by
    WHERE c.order_id = $1 ORDER BY c.new_version DESC LIMIT 50`, [orderId]);
  return rows;
}

export async function readAdminOrderOverview({ startAt, endAt }) {
  const { rows: [totals] } = await query(`WITH period AS (
    SELECT count(*)::integer AS period_orders, count(DISTINCT user_id)::integer AS customers
    FROM orders WHERE created_at >= $1 AND created_at <= $2
  ) SELECT period.*,
    (SELECT count(*)::integer FROM orders WHERE status = 'pending_payment') AS awaiting_payment,
    (SELECT count(*)::integer FROM orders WHERE status = 'shipped') AS shipped,
    (SELECT count(*)::integer FROM orders o JOIN LATERAL (
      SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'succeeded'
      AND p.provider_transaction_id IS NOT NULL AND p.amount_minor = o.total_minor AND p.currency = o.currency
      LIMIT 1
    ) paid ON true WHERE o.status IN ('paid', 'confirmed')
      AND NOT EXISTS (SELECT 1 FROM order_cancellations c WHERE c.order_id = o.id AND c.status <> 'failed')) AS ready_to_ship,
    (SELECT count(*)::integer FROM order_cancellations WHERE status IN ('requested', 'unknown', 'accepted')) AS pending_cancellations,
    (SELECT COALESCE(sum(amount_minor), 0)::bigint FROM order_cancellations WHERE status = 'completed'
      AND action = 'refund' AND updated_at >= $1 AND updated_at <= $2) AS refunds_submitted
    FROM period`, [startAt, endAt]);
  const { rows: daily } = await query(`WITH counts AS (
    SELECT (created_at AT TIME ZONE 'Europe/Stockholm')::date AS date, count(*)::integer AS count
    FROM orders WHERE created_at >= $1 AND created_at <= $2 GROUP BY 1
  ) SELECT to_char(day, 'YYYY-MM-DD') AS date, COALESCE(counts.count, 0)::integer AS count
    FROM generate_series(($1::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
      ($2::timestamptz AT TIME ZONE 'Europe/Stockholm')::date, interval '1 day') day
    LEFT JOIN counts ON counts.date = day::date ORDER BY day`, [startAt, endAt]);
  const { rows: statuses } = await query(`SELECT status, count(*)::integer AS count FROM orders
    WHERE created_at >= $1 AND created_at <= $2 GROUP BY status`, [startAt, endAt]);
  return { ...totals, daily, statuses };
}
