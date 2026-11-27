import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import pg from 'pg';
import request from 'supertest';
import { env } from '../config/env.js';

test('paid cancellation reverses one payment and restores stock once, with durable recovery', { timeout: 20_000 }, async (t) => {
  const schema = `paid_cancel_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { pool } = await import('../db/db.js');
  const { migrate } = await import('../db/migrate.js');
  const original = env.braintree;
  env.braintree = { merchantId: 'test', publicKey: 'test', privateKey: 'test', merchantAccountId: 'sek-test' };
  t.after(async () => {
    env.braintree = original;
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    delete process.env.PGOPTIONS;
  });
  await migrate();
  const { cancelOwnedOrder, getOwnedOrder } = await import('../modules/orders/order.service.js');
  const { register } = await import('../modules/auth/auth.service.js');
  const { default: app } = await import('../app.js');
  const { getBraintreeGateway } = await import('../modules/payments/braintree.client.js');
  const gateway = getBraintreeGateway();
  const owner = await register({ firstName: 'Paid', lastName: 'Tester', phoneNumber: '+46701234567', email: 'paid@example.com', password: 'a long paid cancellation password' });
  const other = await register({ firstName: 'Other', lastName: 'Tester', phoneNumber: '+46701234567', email: 'other@example.com', password: 'another long cancellation password' });
  const categoryId = randomUUID(), productId = randomUUID(), variantId = randomUUID();
  await pool.query("INSERT INTO categories (id, name, slug) VALUES ($1, 'Home', 'home')", [categoryId]);
  await pool.query("INSERT INTO products (id, category_id, slug, name, description, status) VALUES ($1, $2, 'cup', 'Cup', '', 'active')", [productId, categoryId]);
  await pool.query("INSERT INTO product_variants (id, product_id, sku, price_minor) VALUES ($1, $2, 'CUP', 100)", [variantId, productId]);
  await pool.query('INSERT INTO inventory (variant_id, quantity) VALUES ($1, 100)', [variantId]);
  const provider = new Map();
  let mode = 'success';
  let release;
  const find = t.mock.method(gateway.transaction, 'find', async (id) => {
    if (mode === 'find-timeout') throw new Error('Private provider credential');
    return provider.get(id);
  });
  const voidCall = t.mock.method(gateway.transaction, 'void', async (id) => {
    if (mode === 'hold') await new Promise((resolve) => { release = resolve; });
    if (mode === 'reject') return { success: false };
    if (mode === 'timeout-empty') throw new Error('Private provider timeout');
    const transaction = { ...provider.get(id), status: 'voided' };
    provider.set(id, transaction);
    if (mode === 'timeout-accepted') throw new Error('Private timeout after void');
    return { success: true, transaction };
  });
  const refundCall = t.mock.method(gateway.transaction, 'refund', async (id, input) => {
    if (mode === 'reject') return { success: false };
    if (mode === 'timeout-empty') throw new Error('Private provider timeout');
    const transaction = { id: randomUUID(), type: 'credit', refundedTransactionId: id, orderId: input.orderId,
      amount: input.amount, currencyIsoCode: 'SEK', merchantAccountId: 'sek-test', status: 'submitted_for_settlement' };
    provider.set(transaction.id, transaction);
    provider.get(id).refundIds = [transaction.id];
    if (mode === 'timeout-accepted') throw new Error('Private timeout after refund');
    if (mode === 'wrong-refund') return { success: true, transaction: { ...transaction, refundedTransactionId: 'wrong-sale' } };
    if (mode === 'contradictory') return { success: false, transaction };
    return { success: true, transaction };
  });
  t.mock.method(gateway.transaction, 'search', (callback) => {
    let orderId;
    callback({ orderId: () => ({ is: (value) => { orderId = value; } }) });
    return Readable.from([...provider.values()].filter((value) => value.orderId === orderId));
  });
  t.mock.method(console, 'error', () => {});
  t.beforeEach(() => { mode = 'success'; release = undefined; voidCall.mock.resetCalls(); refundCall.mock.resetCalls(); find.mock.resetCalls(); });
  async function order(providerStatus = 'settled', status = 'paid') {
    const id = randomUUID(), paymentId = randomUUID(), saleId = randomUUID();
    await pool.query(`INSERT INTO orders (id, user_id, status, subtotal_minor, delivery_minor, total_minor,
      delivery_address, idempotency_key, request_hash, expires_at)
      VALUES ($1, $2, $3, 200, 0, 200, '{}'::jsonb, $4, 'test', now() + interval '15 minutes')`, [id, owner.user.id, status, randomUUID()]);
    await pool.query(`INSERT INTO order_items (id, order_id, product_variant_id, product_name, sku, quantity, unit_price_minor)
      VALUES ($1, $2, $3, 'Cup', 'CUP', 2, 100)`, [randomUUID(), id, variantId]);
    await pool.query('UPDATE inventory SET quantity = quantity - 2 WHERE variant_id = $1', [variantId]);
    await pool.query(`INSERT INTO payments (id, order_id, idempotency_key, request_hash, amount_minor, currency, status, provider_transaction_id)
      VALUES ($1, $2, $3, 'test', 200, 'SEK', 'succeeded', $4)`, [paymentId, id, randomUUID(), saleId]);
    provider.set(saleId, { id: saleId, orderId: paymentId, type: 'sale', amount: '2.00',
      currencyIsoCode: 'SEK', merchantAccountId: 'sek-test', status: providerStatus });
    return { id, paymentId, saleId };
  }
  const stock = async () => (await pool.query('SELECT quantity FROM inventory WHERE variant_id = $1', [variantId])).rows[0].quantity;
  const saved = async (id) => (await getOwnedOrder(owner.user.id, id));

  await t.test('voids an unsettled payment, preserving purchase and charge records', async () => {
    const { id } = await order('submitted_for_settlement');
    const before = await stock();
    const result = await cancelOwnedOrder(owner.user.id, id);
    assert.equal(result.order.status, 'cancelled');
    assert.equal(result.cancellation.action, 'void');
    assert.equal(result.cancellation.status, 'completed');
    assert.equal(voidCall.mock.callCount(), 1);
    assert.equal(refundCall.mock.callCount(), 0);
    assert.equal(await stock(), before + 2);
    assert.equal((await saved(id)).order.totalMinor, 200);
    assert.equal((await pool.query('SELECT status FROM payments WHERE order_id = $1', [id])).rows[0].status, 'succeeded');
    await cancelOwnedOrder(owner.user.id, id);
    assert.equal(voidCall.mock.callCount(), 1);
    assert.equal(await stock(), before + 2);
  });
  await t.test('refunds a settled/settling payment using a server-derived amount and tracking ID', async () => {
    for (const status of ['settled', 'settling']) {
      const { id, saleId } = await order(status, 'confirmed');
      const result = await cancelOwnedOrder(owner.user.id, id);
      assert.equal(result.cancellation.action, 'refund');
      assert.equal(result.cancellation.status, 'completed');
      assert.deepEqual(refundCall.mock.calls.at(-1).arguments, [saleId, { amount: '2.00', orderId: result.cancellation.id }]);
    }
  });
  await t.test('authentication and ownership prevent provider calls and status leakage', async () => {
    const { id } = await order();
    await assert.rejects(cancelOwnedOrder(other.user.id, id), { status: 404 });
    await request(app).post(`/api/orders/${id}/cancel`).send({}).expect(401);
    assert.equal(find.mock.callCount(), 0);
    assert.equal(refundCall.mock.callCount(), 0);
  });
  await t.test('shipped/delivered orders and mismatched provider data are rejected', async () => {
    for (const status of ['shipped', 'delivered']) {
      const { id } = await order('settled', status);
      await assert.rejects(cancelOwnedOrder(owner.user.id, id), { status: 409 });
    }
    for (const change of [{ amount: '3.00' }, { currencyIsoCode: 'EUR' }, { merchantAccountId: 'foreign' }, { orderId: randomUUID() }, { type: 'credit' }]) {
      const { id, saleId } = await order();
      Object.assign(provider.get(saleId), change);
      await assert.rejects(cancelOwnedOrder(owner.user.id, id), { status: 409 });
    }
    assert.equal(refundCall.mock.callCount(), 0);
  });
  await t.test('unknown payment attempts never authorize a refund', async () => {
    const { id } = await order();
    await pool.query("UPDATE payments SET status = 'unknown' WHERE order_id = $1", [id]);
    await assert.rejects(cancelOwnedOrder(owner.user.id, id), { status: 409 });
    assert.equal(refundCall.mock.callCount(), 0);
  });
  await t.test('a provider lookup timeout is safe to retry because no reversal was dispatched', async () => {
    const { id } = await order();
    mode = 'find-timeout';
    await assert.rejects(cancelOwnedOrder(owner.user.id, id), { status: 503 });
    assert.equal((await saved(id)).cancellation.status, 'requested');
    mode = 'success';
    assert.equal((await cancelOwnedOrder(owner.user.id, id)).order.status, 'cancelled');
    assert.equal(refundCall.mock.callCount(), 1);
  });
  await t.test('concurrent requests dispatch one reversal and restore stock once', async () => {
    const { id } = await order('submitted_for_settlement');
    const before = await stock();
    mode = 'hold';
    const first = cancelOwnedOrder(owner.user.id, id);
    // Wait for the dispatch claim, not an arbitrary provider sleep.
    while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await cancelOwnedOrder(owner.user.id, id);
    assert.equal(second.cancellation.status, 'unknown');
    release();
    await first;
    assert.equal(voidCall.mock.callCount(), 1);
    assert.equal(await stock(), before + 2);
  });
  await t.test('timeouts after provider acceptance recover without another void or refund', async () => {
    for (const status of ['submitted_for_settlement', 'settled']) {
      const { id } = await order(status);
      const before = await stock();
      mode = 'timeout-accepted';
      assert.equal((await cancelOwnedOrder(owner.user.id, id)).cancellation.status, 'unknown');
      assert.equal(await stock(), before);
      mode = 'success';
      const result = await cancelOwnedOrder(owner.user.id, id);
      assert.equal(result.cancellation.status, 'completed');
      assert.equal(await stock(), before + 2);
    }
    assert.equal(voidCall.mock.callCount(), 1);
    assert.equal(refundCall.mock.callCount(), 1);
  });
  await t.test('empty reconciliation never retries an uncertain refund', async () => {
    const { id } = await order();
    mode = 'timeout-empty';
    const first = await cancelOwnedOrder(owner.user.id, id);
    mode = 'success';
    const second = await cancelOwnedOrder(owner.user.id, id);
    assert.equal(first.cancellation.status, 'unknown');
    assert.equal(second.cancellation.status, 'unknown');
    assert.equal(second.order.status, 'paid');
    assert.equal(refundCall.mock.callCount(), 1);
  });
  await t.test('definite rejection leaves the order and stock intact; retry keeps the audit history', async () => {
    const { id } = await order();
    const before = await stock();
    mode = 'reject';
    assert.equal((await cancelOwnedOrder(owner.user.id, id)).cancellation.status, 'failed');
    assert.equal(await stock(), before);
    mode = 'success';
    assert.equal((await cancelOwnedOrder(owner.user.id, id)).cancellation.status, 'completed');
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM order_cancellations WHERE order_id = $1', [id])).rows[0].count, 2);
  });
  await t.test('wrong reversal responses remain uncertain instead of cancelling the order', async () => {
    for (const responseMode of ['wrong-refund', 'contradictory']) {
      const { id } = await order();
      mode = responseMode;
      const result = await cancelOwnedOrder(owner.user.id, id);
      assert.equal(result.cancellation.status, 'unknown');
      assert.equal(result.order.status, 'paid');
    }
  });
  await t.test('inventory failure after accepted refund is recoverable without refunding twice', async () => {
    const { id } = await order();
    const before = await stock();
    await pool.query(`CREATE FUNCTION reject_paid_restore() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.quantity > OLD.quantity THEN RAISE EXCEPTION 'Test inventory failure'; END IF; RETURN NEW; END $$`);
    await pool.query('CREATE TRIGGER reject_paid_restore BEFORE UPDATE ON inventory FOR EACH ROW EXECUTE FUNCTION reject_paid_restore()');
    try {
      await assert.rejects(cancelOwnedOrder(owner.user.id, id));
      const snapshot = await saved(id);
      assert.equal(snapshot.order.status, 'paid');
      assert.equal(snapshot.cancellation.status, 'accepted');
      assert.equal(snapshot.order.items[0].cancelledQuantity, 0);
      assert.equal(await stock(), before);
    } finally {
      await pool.query('DROP TRIGGER reject_paid_restore ON inventory');
      await pool.query('DROP FUNCTION reject_paid_restore()');
    }
    assert.equal((await cancelOwnedOrder(owner.user.id, id)).cancellation.status, 'completed');
    assert.equal(refundCall.mock.callCount(), 1);
    assert.equal(await stock(), before + 2);
  });
  await t.test('HTTP returns 202 while uncertain and 200 after read-only provider recovery', async () => {
    const { id } = await order();
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const post = () => agent.post(`/api/orders/${id}/cancel`).set('Cookie', `shoply_session=${owner.token}`)
      .set('Origin', env.appOrigin).set('X-CSRF-Token', csrf).send({});
    mode = 'timeout-accepted';
    const pending = await post().expect(202);
    assert.equal(pending.body.cancellation.status, 'unknown');
    mode = 'success';
    const done = await post().expect(200);
    assert.equal(done.body.cancellation.status, 'completed');
    const result = await agent.get(`/api/orders/${id}`).set('Cookie', `shoply_session=${owner.token}`).expect(200);
    assert.equal(result.body.cancellation.action, 'refund');
    assert.equal('provider_reversal_id' in result.body.cancellation, false);
  });

  await t.test('database constraints enforce one live reversal and valid recovery states', async () => {
    const { id, paymentId } = await order();
    const result = await cancelOwnedOrder(owner.user.id, id);
    await assert.rejects(pool.query(`INSERT INTO order_cancellations (id, order_id, payment_id, amount_minor, currency)
      VALUES ($1, $2, $3, 200, 'SEK')`, [randomUUID(), id, paymentId]), { code: '23505' });
    await assert.rejects(pool.query("UPDATE order_cancellations SET status = 'invalid' WHERE id = $1", [result.cancellation.id]), { code: '23514' });
    await assert.rejects(pool.query("UPDATE order_cancellations SET action = NULL WHERE id = $1", [result.cancellation.id]), { code: '23514' });
    await assert.rejects(pool.query("UPDATE order_cancellations SET provider_reversal_id = NULL WHERE id = $1", [result.cancellation.id]), { code: '23514' });
    await assert.rejects(pool.query("UPDATE order_cancellations SET currency = 'EUR' WHERE id = $1", [result.cancellation.id]), { code: '23514' });
  });
});
