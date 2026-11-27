CREATE TABLE order_cancellations (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES payments(id),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency = 'SEK'),
  action text CHECK (action IN ('void', 'refund')),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'unknown', 'accepted', 'completed', 'failed')),
  provider_reversal_id text CHECK (provider_reversal_id IS NULL OR length(btrim(provider_reversal_id)) > 0),
  provider_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('unknown', 'accepted', 'completed') OR action IS NOT NULL),
  CHECK (status NOT IN ('accepted', 'completed') OR provider_reversal_id IS NOT NULL)
);
-- Retain failed attempts, but never permit two live reversals for one order.
CREATE UNIQUE INDEX order_cancellations_one_live_idx ON order_cancellations(order_id)
  WHERE status <> 'failed';
CREATE INDEX order_cancellations_history_idx ON order_cancellations(order_id, created_at DESC);
