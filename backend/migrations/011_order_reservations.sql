ALTER TABLE orders
  ADD COLUMN cancel_reason text,
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_status_check CHECK (
    status IN ('pending_payment', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled', 'expired')
  );
