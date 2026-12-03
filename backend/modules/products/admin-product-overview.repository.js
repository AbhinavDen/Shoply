import { query } from '../../db/db.js';

export async function readProductOverview() {
  const { rows: [totals] } = await query(`SELECT count(*)::integer AS total,
    count(*) FILTER (WHERE status = 'active')::integer AS active,
    count(*) FILTER (WHERE status = 'draft')::integer AS draft,
    count(*) FILTER (WHERE status = 'archived')::integer AS archived,
    (SELECT count(*)::integer FROM categories) AS categories FROM products`);
  const { rows: [stock] } = await query(`SELECT
    count(*) FILTER (WHERE COALESCE(i.quantity, 0) = 0)::integer AS out_of_stock,
    count(*) FILTER (WHERE i.quantity BETWEEN 1 AND 5)::integer AS low_stock
    FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN inventory i ON i.variant_id = v.id WHERE v.active AND p.status = 'active'`);
  const { rows: items } = await query(`SELECT product_id, name, sku, quantity FROM (
    SELECT p.id AS product_id, p.name, v.sku, v.id, COALESCE(i.quantity, 0) AS quantity,
      row_number() OVER (PARTITION BY (COALESCE(i.quantity, 0) = 0)
        ORDER BY COALESCE(i.quantity, 0), p.name, v.id) AS group_position
    FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN inventory i ON i.variant_id = v.id
    WHERE v.active AND p.status = 'active' AND COALESCE(i.quantity, 0) <= 5
    ) alerts WHERE group_position <= 5 ORDER BY quantity, name, id`);
  return { ...totals, ...stock, items };
}
