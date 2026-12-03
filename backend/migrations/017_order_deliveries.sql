ALTER TABLE orders
  ADD COLUMN delivered_at timestamptz,
  ADD COLUMN delivered_by uuid REFERENCES users(id),
  ADD CONSTRAINT orders_delivery_complete CHECK (
    (delivered_at IS NULL AND delivered_by IS NULL)
    OR (delivered_at IS NOT NULL AND delivered_by IS NOT NULL
      AND shipped_at IS NOT NULL AND status = 'delivered')
  );

-- Existing delivered orders retain their status without inventing an actor/date.
