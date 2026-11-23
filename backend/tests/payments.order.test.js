import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';

test('sandbox order payments prevent duplicate charges and recover uncertain outcomes', async (t) => {
  const schema = `order_payments_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const originalConfig = env.braintree;
  env.braintree = { merchantId: 'test', publicKey: 'test', privateKey: 'test', merchantAccountId: 'sek-account' };
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  const { getBraintreeGateway } = await import('../modules/payments/braintree.client.js');
  const { payForOrder, reconcileOrderPayment, readOrderPayment } = await import('../modules/payments/order-payment.service.js');
  const { cancelOrderAndRelease } = await import('../modules/orders/index.js');
  const gateway = getBraintreeGateway();
  const { default: app } = await import('../app.js');
  t.after(async () => {
    env.braintree = originalConfig;
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const userId = randomUUID(), otherId = randomUUID(), categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  for (const id of [userId, otherId]) {
    await pool.query(`INSERT INTO users (id, first_name, last_name, phone_number, email, password_hash)
      VALUES ($1, 'Payment', 'Tester', '+46701234567', $2, 'test-hash')`, [id, `${id}@example.com`]);
  }
  await pool.query("INSERT INTO braintree_customers (user_id, braintree_customer_id) VALUES ($1, 'owner-vault')", [userId]);
  await pool.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  await pool.query("INSERT INTO products (id, category_id, slug, name, description) VALUES ($1, $2, 'cup', 'Cup', '')", [productId, categoryId]);
  await pool.query("INSERT INTO product_variants (id, product_id, sku, price_minor) VALUES ($1, $2, 'CUP', 1234)", [variantId, productId]);
  await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 100)', [variantId]);
  const card = { token: 'owner-card', customerId: 'owner-vault', cardType: 'Visa', last4: '1111', expirationMonth: '12', expirationYear: '2099' };
  t.mock.method(gateway.customer, 'find', async () => ({ id: 'owner-vault', creditCards: [card] }));
  t.mock.method(gateway.merchantAccount, 'find', async () => ({ currencyIsoCode: 'SEK' }));
  let saleWork;
  let providerTransactions = [];
  const accepted = (input) => ({ id: randomUUID(), orderId: input.orderId, amount: input.amount,
    currencyIsoCode: 'SEK', merchantAccountId: 'sek-account', status: 'submitted_for_settlement' });
  const sale = t.mock.method(gateway.transaction, 'sale', async (input) => {
    if (saleWork) return saleWork(input);
    const transaction = accepted(input);
    providerTransactions = [transaction];
    return { success: true, transaction };
  });
  t.mock.method(gateway.transaction, 'search', () => Readable.from(providerTransactions));
  t.mock.method(gateway.transaction, 'find', async (id) => providerTransactions.find((item) => item.id === id));
  async function order() {
    const id = randomUUID();
    await pool.query(`INSERT INTO orders (id, user_id, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, 1234, 0, 1234, '{}'::jsonb, $3, 'test', now() + interval '15 minutes')`, [id, userId, randomUUID()]);
    await pool.query(`INSERT INTO order_items (id, order_id, product_variant_id, product_name, sku, quantity, unit_price_minor)
      VALUES ($1, $2, $3, 'Cup', 'CUP', 1, 1234)`, [randomUUID(), id, variantId]);
    await pool.query('UPDATE inventory SET quantity = quantity - 1 WHERE variant_id = $1', [variantId]);
    return id;
  }
  const input = (payment = { paymentMethodToken: 'owner-card' }) => ({ ...payment, idempotencyKey: randomUUID() });
  const status = async (id) => (await pool.query('SELECT status FROM orders WHERE id = $1', [id])).rows[0].status;

  await t.test('order overview adds current variant images while preserving purchased snapshots', async () => {
    const id = await order();
    assert.equal((await readOrderPayment(userId, id)).order.items[0].image, null);
    for (const [position, imageVariantId] of [null, variantId].entries()) {
      await pool.query(`INSERT INTO product_images
        (id, product_id, variant_id, storage_key, alt_text, width, height, position)
        VALUES ($1, $2, $3, $4, 'Cup photo', 400, 400, $5)`,
      [randomUUID(), productId, imageVariantId, `products/cup-${position}.webp`, position]);
    }
    await pool.query("UPDATE products SET name = 'Renamed catalog cup' WHERE id = $1", [productId]);
    const item = (await readOrderPayment(userId, id)).order.items[0];
    assert.equal(item.image.url, '/images/products/cup-1.webp');
    assert.equal(item.image.alt, 'Cup photo');
    assert.equal(item.name, 'Cup');
    assert.equal(item.unitPriceMinor, 1234);
    await assert.rejects(readOrderPayment(otherId, id), { status: 404 });
  });

  await t.test('saved cards charge the stored total outside the database transaction and replay once', async () => {
    const id = await order();
    const body = input();
    saleWork = async (saleInput) => {
      assert.equal(saleInput.amount, '12.34');
      assert.equal(saleInput.paymentMethodToken, 'owner-card');
      const probe = await pool.connect();
      try {
        await probe.query('BEGIN');
        await probe.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE NOWAIT', [id]);
      } finally { await probe.query('ROLLBACK'); probe.release(); }
      return { success: true, transaction: accepted(saleInput) };
    };
    const before = sale.mock.callCount();
    assert.equal((await payForOrder(userId, id, body)).payment.status, 'succeeded');
    assert.equal(await status(id), 'paid');
    assert.equal((await payForOrder(userId, id, body)).payment.status, 'succeeded');
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'succeeded');
    assert.equal(sale.mock.callCount(), before + 1);
    await assert.rejects(payForOrder(userId, id, { ...body, paymentMethodToken: 'changed' }), { status: 409 });
    saleWork = undefined;
  });

  await t.test('unsaved card uses its nonce and explicitly disables vaulting', async () => {
    const id = await order();
    const result = await payForOrder(userId, id, input({ paymentMethodNonce: 'single-use-test-nonce' }));
    assert.equal(result.payment.status, 'succeeded');
    const sent = sale.mock.calls.at(-1).arguments[0];
    assert.equal(sent.paymentMethodNonce, 'single-use-test-nonce');
    assert.equal(sent.options.storeInVaultOnSuccess, false);
    assert.equal('paymentMethodToken' in sent, false);
  });

  await t.test('foreign orders and saved cards never reach a sale', async () => {
    const id = await order(), before = sale.mock.callCount();
    await assert.rejects(payForOrder(otherId, id, input()), { status: 404 });
    await assert.rejects(payForOrder(userId, id, input({ paymentMethodToken: 'foreign-card' })), { status: 422 });
    assert.equal(sale.mock.callCount(), before);
    assert.equal(await status(id), 'pending_payment');
  });

  await t.test('a definite decline permits a new attempt for the same order', async () => {
    const id = await order();
    saleWork = async () => ({ success: false });
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'declined');
    saleWork = undefined;
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'succeeded');
  });

  await t.test('missing SEK configuration or mismatched provider results cannot mark an order paid', async () => {
    const id = await order(), before = sale.mock.callCount();
    env.braintree.merchantAccountId = '';
    try {
      await assert.rejects(payForOrder(userId, id, input()), { status: 503 });
      assert.equal(sale.mock.callCount(), before);
    } finally { env.braintree.merchantAccountId = 'sek-account'; }
    saleWork = async (sent) => ({ success: true, transaction: { ...accepted(sent), currencyIsoCode: 'EUR' } });
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'unknown');
    assert.equal(await status(id), 'pending_payment');
    saleWork = undefined;
  });

  await t.test('a timeout blocks another sale and provider search recovers the accepted charge', async () => {
    const id = await order(), before = sale.mock.callCount();
    saleWork = async (sent) => { providerTransactions = [accepted(sent)]; throw new Error('Timeout after accepted sale'); };
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'unknown');
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'unknown');
    assert.equal(sale.mock.callCount(), before + 1);
    assert.equal((await reconcileOrderPayment(userId, id)).payment.status, 'succeeded');
    assert.equal(await status(id), 'paid');
    saleWork = undefined;
  });

  await t.test('empty recovery search stays uncertain and cannot trigger another charge', async () => {
    const id = await order(), before = sale.mock.callCount();
    saleWork = async () => { providerTransactions = []; throw new Error('Timeout'); };
    await payForOrder(userId, id, input());
    assert.equal((await reconcileOrderPayment(userId, id)).payment.status, 'unknown');
    await payForOrder(userId, id, input());
    assert.equal(sale.mock.callCount(), before + 1);
    saleWork = undefined;
  });

  await t.test('concurrent payment requests claim only one sale', async () => {
    const id = await order(), before = sale.mock.callCount();
    let release;
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    saleWork = async (sent) => {
      started();
      await new Promise((resolve) => { release = resolve; });
      return { success: true, transaction: accepted(sent) };
    };
    const first = payForOrder(userId, id, input());
    await ready;
    try {
      assert.equal((await payForOrder(userId, id, input())).payment.status, 'processing');
    } finally { release(); }
    assert.equal((await first).payment.status, 'succeeded');
    assert.equal(sale.mock.callCount(), before + 1);
    saleWork = undefined;
  });

  await t.test('expiry during the provider call records refund review without reviving the order', async (t) => {
    t.mock.method(console, 'error', () => {});
    const id = await order();
    saleWork = async (sent) => {
      await pool.query("UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = $1", [id]);
      await cancelOrderAndRelease(id, 'expired');
      return { success: true, transaction: accepted(sent) };
    };
    assert.equal((await payForOrder(userId, id, input())).payment.status, 'refund_required');
    assert.equal(await status(id), 'cancelled');
    saleWork = undefined;
  });

  await t.test('database failure after provider acceptance rolls back payment and paid transition together', async () => {
    const id = await order();
    await pool.query(`CREATE FUNCTION reject_paid_payment() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status = 'succeeded' THEN RAISE EXCEPTION 'Test finalization failure'; END IF; RETURN NEW; END $$`);
    await pool.query('CREATE TRIGGER reject_paid_payment BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION reject_paid_payment()');
    try {
      await assert.rejects(payForOrder(userId, id, input()), { code: 'P0001' });
      assert.equal(await status(id), 'pending_payment');
    } finally {
      await pool.query('DROP TRIGGER reject_paid_payment ON payments');
      await pool.query('DROP FUNCTION reject_paid_payment()');
    }
    assert.equal((await reconcileOrderPayment(userId, id)).payment.status, 'succeeded');
  });

  await t.test('HTTP payment routes enforce authentication, CSRF and input validation', async () => {
    const id = await order();
    await request(app).post(`/api/payments/orders/${id}`).send({ paymentMethodToken: 'owner-card' }).expect(401);
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
    await agent.post('/api/auth/register').set('Origin', env.appOrigin).set('X-CSRF-Token', csrf)
      .send({ firstName: 'Route', lastName: 'Tester', phoneNumber: '0701234567', email: 'payment-route@example.com', password: 'secure payment route test password' }).expect(201);
    await agent.post(`/api/payments/orders/${id}`).send({}).expect(403);
    const token = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const post = (body) => agent.post(`/api/payments/orders/${id}`).set('Origin', env.appOrigin)
      .set('X-CSRF-Token', token).set('Idempotency-Key', randomUUID()).send(body);
    await post({ paymentMethodToken: 'card', paymentMethodNonce: 'nonce' }).expect(400);
    await post({ paymentMethodNonce: 'nonce', amount: 1 }).expect(400);
    await post({ paymentMethodNonce: 'nonce' }).expect(404);
    await agent.get(`/api/payments/orders/${id}`).expect(404);
  });
});
