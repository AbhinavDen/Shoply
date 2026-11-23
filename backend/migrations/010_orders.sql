CREATE TABLE orders (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'confirmed', 'shipped', 'delivered', 'cancelled', 'expired')),
  currency text NOT NULL DEFAULT 'SEK' CHECK (currency = 'SEK'),
  subtotal_minor integer NOT NULL CHECK (subtotal_minor >= 0),
  delivery_minor integer NOT NULL CHECK (delivery_minor >= 0),
  total_minor integer NOT NULL CHECK (total_minor >= 0),
  delivery_address jsonb NOT NULL CHECK (jsonb_typeof(delivery_address) = 'object'),
  idempotency_key varchar(255) NOT NULL CHECK (length(btrim(idempotency_key)) > 0),
  request_hash text NOT NULL CHECK (length(btrim(request_hash)) > 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (total_minor::bigint = subtotal_minor::bigint + delivery_minor::bigint),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX orders_user_created_idx ON orders(user_id, created_at DESC);
CREATE INDEX orders_pending_expiry_idx ON orders(expires_at) WHERE status = 'pending_payment';

CREATE TABLE order_items (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_variant_id uuid REFERENCES product_variants(id) ON DELETE SET NULL,
  product_name varchar(160) NOT NULL CHECK (length(btrim(product_name)) > 0),
  sku varchar(100) NOT NULL CHECK (length(btrim(sku)) > 0),
  options jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(options) = 'object'),
  quantity integer NOT NULL CHECK (quantity > 0),
  cancelled_quantity integer NOT NULL DEFAULT 0 CHECK (cancelled_quantity BETWEEN 0 AND quantity),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0)
);
CREATE INDEX order_items_order_idx ON order_items(order_id);
CREATE INDEX order_items_variant_idx ON order_items(product_variant_id) WHERE product_variant_id IS NOT NULL;
