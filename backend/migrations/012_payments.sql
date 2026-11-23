CREATE TABLE payments (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (length(btrim(request_hash)) > 0),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency = 'SEK'),
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'succeeded', 'declined', 'unknown', 'refund_required')),
  provider_transaction_id text UNIQUE
    CHECK (provider_transaction_id IS NULL OR length(btrim(provider_transaction_id)) > 0),
  provider_status text,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, idempotency_key)
);

CREATE UNIQUE INDEX payments_one_active_per_order_idx ON payments(order_id)
  WHERE status IN ('processing', 'unknown', 'succeeded', 'refund_required');
