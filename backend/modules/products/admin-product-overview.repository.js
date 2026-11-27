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
  const { rows: items } = await query(`SELECT p.id AS product_id, p.name, v.sku, COALESCE(i.quantity, 0) AS quantity
    FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN inventory i ON i.variant_id = v.id
    WHERE v.active AND p.status = 'active' AND COALESCE(i.quantity, 0) <= 5
    ORDER BY COALESCE(i.quantity, 0), p.name, v.id LIMIT 5`);
  return { ...totals, ...stock, items };
}
