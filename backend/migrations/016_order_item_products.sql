-- Keep the product link even when a purchased variant is removed from the catalog.
ALTER TABLE order_items
  ADD COLUMN product_id uuid REFERENCES products(id) ON DELETE RESTRICT;

UPDATE order_items oi
SET product_id = v.product_id
FROM product_variants v
WHERE v.id = oi.product_variant_id;

-- Historical items whose variants were already deleted cannot be linked safely.
CREATE INDEX order_items_product_idx ON order_items(product_id) WHERE product_id IS NOT NULL;
