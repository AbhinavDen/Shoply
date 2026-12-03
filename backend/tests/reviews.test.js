import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';

test('verified product reviews persist, enforce ownership and update catalog summaries', async (t) => {
  const schema = `reviews_test_${randomBytes(8).toString('hex')}`;
  const database = new pg.Pool(env.db);
  await database.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  t.after(async () => { await pool.end(); await database.query(`DROP SCHEMA ${schema} CASCADE`); await database.end(); delete process.env.PGOPTIONS; });
  await migrate();
  const { default: app } = await import('../app.js');
  const buyer = request.agent(app), other = request.agent(app), staff = request.agent(app);
  async function mutate(agent, method, path, body) {
    const csrf = await agent.get('/api/auth/csrf').expect(200);
    return agent[method](path).set('Origin', env.appOrigin).set('X-CSRF-Token', csrf.body.csrfToken).send(body);
  }
  const users = [];
  for (const [i, agent] of [buyer, other, staff].entries()) {
    const r = await mutate(agent, 'post', '/api/auth/register', { firstName: 'Alex', lastName: 'Shopper', phoneNumber: '0701234567', email: `review${i}@example.com`, password: 'a long review test password' });
    assert.equal(r.status, 201); users.push(r.body.user.id);
  }
  await pool.query("UPDATE users SET role='admin' WHERE id=$1", [users[2]]);
  const categoryId=randomUUID(), productId=randomUUID(), variantId=randomUUID(), orderId=randomUUID(), itemId=randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO categories(id,name,slug) VALUES ($1,'Home','home')", [categoryId]);
    await client.query("INSERT INTO products(id,category_id,slug,name,description,status) VALUES ($1,$2,'cup','Cup','','active')", [productId,categoryId]);
    await client.query("INSERT INTO product_variants(id,product_id,sku,price_minor) VALUES ($1,$2,'CUP',100)", [variantId,productId]);
    await client.query('INSERT INTO inventory(variant_id,quantity) VALUES ($1,10)', [variantId]);
    await client.query(`INSERT INTO orders(id,user_id,status,subtotal_minor,delivery_minor,total_minor,delivery_address,idempotency_key,request_hash,expires_at)
      VALUES ($1,$2,'paid',100,0,100,'{}',$3,'hash',now()+interval '1 hour')`, [orderId,users[0],randomUUID()]);
    await client.query(`INSERT INTO order_items(id,order_id,product_id,product_variant_id,product_name,sku,quantity,unit_price_minor)
      VALUES ($1,$2,$3,$4,'Cup','CUP',1,100)`, [itemId,orderId,productId,variantId]);
    await client.query('COMMIT');
  } finally { await client.query('ROLLBACK'); client.release(); }
  const path = `/api/products/${productId}/reviews`;
  const input = { rating: 4, title: ' Everyday cup ', body: ' Comfortable to use every morning. ' };
  let reviewId;
  await t.test('public empty state, private eligibility and strict mutation protections', async () => {
    const empty = await request(app).get(path).expect(200);
    assert.deepEqual(empty.body.summary, { count: 0, average: null });
    assert.deepEqual(empty.body.items, []);
    await request(app).get(`${path}/eligibility`).expect(401);
    await request(app).post(path).send(input).expect(401);
    await buyer.post(path).send(input).expect(403);
    assert.equal((await mutate(buyer,'post',path,input)).status,403);
    await pool.query("UPDATE orders SET status='delivered' WHERE id=$1", [orderId]);
    const eligible = await buyer.get(`${path}/eligibility`).expect(200);
    assert.equal(eligible.body.eligible,true);
    assert.equal(eligible.headers['cache-control'],'no-store');
    assert.equal((await mutate(other,'post',path,input)).status,403);
    for (const body of [{ ...input, rating: 0 },{ ...input, rating: 1.5 },{ ...input, rating: 6 },{ ...input, body: 'short' },{ ...input, userId: users[1] },{ ...input, orderItemId: itemId }]) {
      assert.equal((await mutate(buyer,'post',path,body)).status,400);
    }
    await pool.query('UPDATE order_items SET cancelled_quantity=quantity WHERE id=$1',[itemId]);
    assert.equal((await mutate(buyer,'post',path,input)).status,403);
    await pool.query('UPDATE order_items SET cancelled_quantity=0 WHERE id=$1',[itemId]);
  });
  await t.test('simultaneous creation allows one review and summaries reflect real ratings', async () => {
    const results = await Promise.all([mutate(buyer,'post',path,input),mutate(buyer,'post',path,input)]);
    assert.deepEqual(results.map((r)=>r.status).sort(),[201,409]);
    reviewId=results.find((r)=>r.status===201).body.id;
    const list=await request(app).get(`${path}?sort=highest`).expect(200);
    assert.deepEqual(list.body.summary,{count:1,average:4});
    assert.equal(list.body.items[0].title,'Everyday cup');
    assert.equal(list.body.items[0].author,'Alex S.');
    assert.equal(list.body.items[0].userId,undefined);
    const catalog=await request(app).get('/api/products').expect(200);
    assert.deepEqual(catalog.body.items[0].reviewSummary,{count:1,average:4});
    const detail=await request(app).get(`/api/products/${productId}`).expect(200);
    assert.deepEqual(detail.body.product.reviewSummary,{count:1,average:4});
    assert.equal((await buyer.get('/api/reviews/mine').expect(200)).body.items.length,1);
    assert.equal((await other.get('/api/reviews/mine').expect(200)).body.items.length,0);
    await request(app).get(`${path}?page=0`).expect(400);
    await request(app).get(`${path}?sort=sql`).expect(400);
  });
  await t.test('editing and deleting enforce ownership and mutations require CSRF', async () => {
    const target=`/api/reviews/${reviewId}`;
    assert.equal((await mutate(other,'patch',target,input)).status,404);
    assert.equal((await mutate(other,'delete',target,{})).status,404);
    await buyer.patch(target).send(input).expect(403);
    assert.equal((await mutate(buyer,'patch',target,{...input,rating:5})).status,200);
    assert.deepEqual((await request(app).get(path)).body.summary,{count:1,average:5});
  });
  await t.test('moderation hides public content and totals without rewriting the customer review', async () => {
    const target=`/api/admin/reviews/${reviewId}`;
    await request(app).get('/api/admin/reviews').expect(401);
    assert.equal((await mutate(buyer,'patch',target,{hidden:true,reason:'Personal information'})).status,403);
    await staff.patch(target).send({hidden:true,reason:'Personal information'}).expect(403);
    assert.equal((await mutate(staff,'patch',target,{hidden:true,reason:'Personal information'})).status,200);
    assert.deepEqual((await request(app).get(path)).body.summary,{count:0,average:null});
    assert.equal((await request(app).get(path)).body.items.length,0);
    assert.equal((await buyer.get('/api/reviews/mine')).body.items[0].hidden,true);
    assert.equal((await mutate(buyer,'patch',`/api/reviews/${reviewId}`,input)).status,200);
    assert.equal((await request(app).get(path)).body.items.length,0);
    assert.equal((await staff.get('/api/admin/reviews')).body.items[0].rating,4);
    assert.equal((await mutate(staff,'patch',target,{hidden:false,reason:'Personal details removed'})).status,200);
    assert.deepEqual((await request(app).get(path)).body.summary,{count:1,average:4});
    const {rows:[saved]}=await pool.query('SELECT moderated_by,moderation_reason FROM reviews WHERE id=$1',[reviewId]);
    assert.equal(saved.moderated_by,users[2]); assert.equal(saved.moderation_reason,'Personal details removed');
  });
  await t.test('deletion removes ratings and a deleted variant does not remove purchase eligibility', async () => {
    assert.equal((await mutate(buyer,'delete',`/api/reviews/${reviewId}`,{})).status,200);
    assert.deepEqual((await request(app).get(path)).body.summary,{count:0,average:null});
    await pool.query('DELETE FROM product_variants WHERE id=$1',[variantId]);
    assert.equal((await buyer.get(`${path}/eligibility`)).body.eligible,true);
    assert.equal((await mutate(buyer,'post',path,input)).status,201);
    await request(app).get(path).expect(404);
  });
});
