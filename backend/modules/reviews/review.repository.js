import { query } from '../../db/db.js';

export async function visibleProduct(id) {
  const { rows } = await query(`SELECT id FROM products p WHERE id=$1 AND status='active'
    AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.active)`, [id]);
  return Boolean(rows[0]);
}

export async function summaries(ids, run = query) {
  if (!ids.length) return {};
  const { rows } = await run(`SELECT product_id, count(*)::int AS count,
    round(avg(rating), 1)::float AS average FROM reviews
    WHERE product_id=ANY($1::uuid[]) AND NOT hidden GROUP BY product_id`, [ids]);
  return Object.fromEntries(rows.map((r) => [r.product_id, { count: r.count, average: r.average }]));
}

const columns = `r.id, r.product_id AS "productId", r.rating, r.title, r.body, r.hidden,
  r.moderation_reason AS "moderationReason", r.created_at AS "createdAt", r.updated_at AS "updatedAt",
  p.name AS "productName", concat(u.first_name, ' ', left(u.last_name, 1), '.') AS author`;

export async function list({ productId = null, userId = null, admin = false, page, sort = 'newest' }) {
  const order = sort === 'highest' ? 'r.rating DESC, r.created_at DESC, r.id DESC'
    : sort === 'lowest' ? 'r.rating ASC, r.created_at DESC, r.id DESC' : 'r.created_at DESC, r.id DESC';
  const { rows: [result] } = await query(`WITH matching AS (
    SELECT ${columns} FROM reviews r JOIN products p ON p.id=r.product_id JOIN users u ON u.id=r.user_id
    WHERE ($1::uuid IS NULL OR r.product_id=$1) AND ($2::uuid IS NULL OR r.user_id=$2)
      AND ($3 OR $2::uuid IS NOT NULL OR NOT r.hidden)
  ), page_rows AS (SELECT * FROM matching r ORDER BY ${order.replaceAll('r.created_at', 'r."createdAt"')} LIMIT 10 OFFSET $4)
  SELECT (SELECT count(*)::int FROM matching) AS total,
    COALESCE((SELECT json_agg(page_rows) FROM page_rows), '[]'::json) AS items`,
  [productId, userId, admin, (page - 1) * 10]);
  if (!userId && !admin) result.items = result.items.map(({ hidden, moderationReason, ...item }) => { void hidden; void moderationReason; return item; });
  return { items: result.items, pagination: { page, limit: 10, total: result.total, totalPages: Math.ceil(result.total / 10) } };
}

export async function ownReview(userId, productId) {
  const { rows } = await query(`SELECT id, rating, title, body, hidden, moderation_reason AS "moderationReason"
    FROM reviews WHERE user_id=$1 AND product_id=$2`, [userId, productId]);
  return rows[0] || null;
}

export async function insert(id, userId, productId, orderItemId, input) {
  return query(`INSERT INTO reviews(id,user_id,product_id,order_item_id,rating,title,body)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [id,userId,productId,orderItemId,input.rating,input.title,input.body]);
}
export async function update(userId, id, input) {
  return query(`UPDATE reviews SET rating=$3,title=$4,body=$5,updated_at=clock_timestamp()
    WHERE id=$1 AND user_id=$2 RETURNING product_id`, [id,userId,input.rating,input.title,input.body]);
}
export async function remove(userId, id) {
  return query('DELETE FROM reviews WHERE id=$1 AND user_id=$2 RETURNING product_id', [id,userId]);
}
export async function moderate(id, adminId, input) {
  return query(`UPDATE reviews SET hidden=$2,moderation_reason=$3,moderated_by=$4,moderated_at=clock_timestamp()
    WHERE id=$1 RETURNING product_id`, [id,input.hidden,input.reason,adminId]);
}
