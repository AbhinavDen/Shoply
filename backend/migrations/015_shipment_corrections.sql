ALTER TABLE orders ADD COLUMN shipment_version integer NOT NULL DEFAULT 0 CHECK (shipment_version >= 0);
UPDATE orders SET shipment_version = 1 WHERE shipped_at IS NOT NULL;

CREATE TABLE shipment_corrections (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  request_id uuid NOT NULL,
  previous_carrier varchar(100) NOT NULL,
  previous_tracking_number varchar(120) NOT NULL,
  new_carrier varchar(100) NOT NULL CHECK (length(btrim(new_carrier)) > 0),
  new_tracking_number varchar(120) NOT NULL CHECK (length(btrim(new_tracking_number)) > 0),
  previous_version integer NOT NULL CHECK (previous_version > 0),
  new_version integer NOT NULL CHECK (new_version = previous_version + 1),
  reason varchar(500) NOT NULL CHECK (length(btrim(reason)) > 0),
  changed_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (order_id, request_id),
  UNIQUE (order_id, new_version)
);
CREATE INDEX shipment_corrections_history_idx ON shipment_corrections(order_id, created_at DESC, id DESC);
