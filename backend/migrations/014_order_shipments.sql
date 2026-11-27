ALTER TABLE orders
  ADD COLUMN shipping_carrier varchar(100),
  ADD COLUMN tracking_number varchar(120),
  ADD COLUMN shipped_at timestamptz,
  ADD COLUMN shipped_by uuid REFERENCES users(id),
  ADD CONSTRAINT orders_shipment_complete CHECK (
    (shipping_carrier IS NULL AND tracking_number IS NULL AND shipped_at IS NULL AND shipped_by IS NULL)
    OR (shipping_carrier IS NOT NULL AND length(btrim(shipping_carrier)) > 0
      AND tracking_number IS NOT NULL AND length(btrim(tracking_number)) > 0
      AND shipped_at IS NOT NULL AND shipped_by IS NOT NULL
      AND status IN ('shipped', 'delivered'))
  );
