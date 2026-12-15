-- The dashboard and order list page by date before loading item/payment details.
CREATE INDEX IF NOT EXISTS orders_created_id_idx
  ON orders (created_at DESC, id DESC) INCLUDE (user_id, status);
CREATE INDEX IF NOT EXISTS orders_status_created_id_idx
  ON orders (status, created_at DESC, id DESC) INCLUDE (user_id, total_minor, currency);

-- Preserve deterministic latest-attempt ordering without per-order sorts.
CREATE INDEX IF NOT EXISTS payments_order_created_id_idx
  ON payments (order_id, created_at DESC, id DESC) INCLUDE (status);

-- Period revenue and unresolved-payment counts have different, narrow predicates.
CREATE INDEX IF NOT EXISTS payments_success_created_idx
  ON payments (created_at) INCLUDE (amount_minor) WHERE status = 'succeeded';
CREATE INDEX IF NOT EXISTS payments_review_order_idx
  ON payments (order_id) WHERE status IN ('unknown', 'refund_required');

-- Check shipping eligibility for eligible orders, without hashing all successful sales.
CREATE INDEX IF NOT EXISTS payments_shipping_order_idx
  ON payments (order_id) INCLUDE (amount_minor, currency)
  WHERE status = 'succeeded' AND provider_transaction_id IS NOT NULL;
