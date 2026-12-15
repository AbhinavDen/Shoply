import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { connect, dateInStockholm, localTime, parseArgs, readConfig, shiftDate, stableId, validateDate } from '../scripts/simulation/common.js';
import { generate, generateDay } from '../scripts/simulation/generate-daily.js';
import { cleanup } from '../scripts/simulation/cleanup.js';

const configEnv = {
  SIMULATION_ENABLED: 'true', SIMULATION_DB_HOST: '127.0.0.1', SIMULATION_DB_NAME: 'shoply_bi',
  SIMULATION_DB_USER: 'shoply_simulator', SIMULATION_DB_PASSWORD: 'test-only',
  SIMULATION_SEED: 'integration-test-v1', SIMULATION_START_DATE: '2026-09-01',
};

test('calendar helpers handle Stockholm dates, DST, leap years and invalid input', () => {
  assert.equal(dateInStockholm(new Date('2026-12-15T23:30:00Z')), '2026-12-16');
  assert.equal(shiftDate('2024-02-28', 1), '2024-02-29');
  assert.equal(localTime('2026-03-30') - localTime('2026-03-29'), 23 * 3600000);
  assert.equal(localTime('2026-10-26') - localTime('2026-10-25'), 25 * 3600000);
  assert.equal(localTime('2026-12-15', 12).toISOString(), '2026-12-15T11:00:00.000Z');
  for (const date of ['2026-02-29', '2026-13-01', '2026-1-01', 'yesterday']) assert.throws(() => validateDate(date));
  assert.equal(stableId('order:one'), stableId('order:one'));
  assert.notEqual(stableId('order:one'), stableId('order:two'));
});

test('configuration and arguments fail closed without borrowing app credentials', () => {
  assert.throws(() => readConfig({ POSTGRES_DB: 'shoply_bi' }), /SIMULATION_ENABLED/);
  assert.throws(() => readConfig({ ...configEnv, SIMULATION_DB_NAME: 'webshop' }), /restricted/);
  assert.throws(() => readConfig({ ...configEnv, SIMULATION_DB_PASSWORD: '' }), /Missing/);
  assert.throws(() => readConfig({ ...configEnv, SIMULATION_ORDERS_PER_DAY: '1000000' }), /1–1000/);
  assert.throws(() => parseArgs(['--force']), /Unknown/);
  assert.throws(() => parseArgs(['--date'], ['date']), /incomplete/);
  assert.deepEqual(parseArgs(['--date', '2026-09-01', '--dry-run'], ['date']), { date: '2026-09-01', dryRun: true });
  assert.equal(readConfig(configEnv).orders, 100);
});

test('generator and cleanup preserve relational data using a restricted PostgreSQL role', {
  skip: !process.env.SIMULATION_TEST_ADMIN_URL && 'Set SIMULATION_TEST_ADMIN_URL to a disposable PostgreSQL cluster.',
}, async (t) => {
  const admin = new pg.Client({ connectionString: process.env.SIMULATION_TEST_ADMIN_URL });
  await admin.connect();
  // Never reuse, reset, or drop an existing shoply_bi database.
  if ((await admin.query("SELECT 1 FROM pg_database WHERE datname='shoply_bi'")).rowCount) {
    await admin.end();
    throw new Error('Tests require a disposable cluster without an existing shoply_bi database.');
  }
  let owner;
  let worker;
  let roleCreated = false;
  await admin.query('CREATE DATABASE shoply_bi');
  t.after(async () => {
    if (worker) await worker.end();
    if (owner) await owner.end();
    await admin.query('DROP DATABASE shoply_bi WITH (FORCE)');
    if (roleCreated) await admin.query('DROP ROLE shoply_simulator');
    await admin.end();
  });
  const adminUrl = new URL(process.env.SIMULATION_TEST_ADMIN_URL);
  adminUrl.pathname = '/shoply_bi';
  owner = new pg.Client({ connectionString: adminUrl.href });
  await owner.connect();
  const migrations = new URL('../migrations/', import.meta.url);
  await owner.query('BEGIN');
  for (const file of (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()) {
    await owner.query(await readFile(new URL(file, migrations), 'utf8'));
  }
  await owner.query('COMMIT');
  await owner.query(await readFile(new URL('../scripts/simulation/schema.sql', import.meta.url), 'utf8'));
  await owner.query('CREATE ROLE shoply_simulator LOGIN');
  roleCreated = true;
  await owner.query(await readFile(new URL('../scripts/simulation/grants.sql', import.meta.url), 'utf8'));
  const config = readConfig({ ...configEnv, SIMULATION_DB_HOST: adminUrl.hostname,
    SIMULATION_DB_PORT: adminUrl.port || '5432' });
  const scalar = async (sql, params = []) => Object.values((await owner.query(sql, params)).rows[0])[0];

  worker = await connect(config);
  await t.test('overlapping generator and cleanup processes are rejected', async () => {
    await assert.rejects(connect(config), /Another simulation/);
  });
  await t.test('missing catalog fails without creating users or run markers', async () => {
    await assert.rejects(generateDay(worker, config, '2026-09-01'), /No active/);
    assert.equal(await scalar('SELECT count(*)::int FROM users'), 0);
    assert.equal(await scalar('SELECT count(*)::int FROM simulation.runs'), 0);
  });

  const categoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const baselineUser = randomUUID();
  await owner.query('BEGIN');
  await owner.query("INSERT INTO categories(id,name,slug) VALUES ($1,'Test','test')", [categoryId]);
  await owner.query("INSERT INTO products(id,category_id,slug,name,description,status) VALUES ($1,$2,'test','Test product','Test','active')", [productId, categoryId]);
  await owner.query("INSERT INTO product_variants(id,product_id,sku,price_minor) VALUES ($1,$2,'TEST-1',19900)", [variantId, productId]);
  await owner.query('INSERT INTO inventory(variant_id,quantity) VALUES ($1,123)', [variantId]);
  await owner.query(`INSERT INTO users(id,first_name,last_name,phone_number,email,password_hash)
    VALUES ($1,'Existing','User','+46700000001','existing@example.invalid','not-used-by-tests')`, [baselineUser]);
  await owner.query('COMMIT');

  await t.test('generation preview rolls back every table', async () => {
    const result = await generateDay(worker, config, '2026-09-01', { dryRun: true });
    assert.ok(result.orders >= 80 && result.orders <= 120);
    assert.equal(await scalar('SELECT count(*)::int FROM orders'), 0);
    assert.equal(await scalar('SELECT count(*)::int FROM users'), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM simulation.runs'), 0);
  });
  await t.test('a day is atomic, retryable and respects totals and customer timestamps', async () => {
    const result = await generateDay(worker, config, '2026-09-01');
    assert.equal(result.users, 10);
    assert.deepEqual(await generateDay(worker, config, '2026-09-01'), { date: '2026-09-01', skipped: true });
    assert.equal(await scalar('SELECT count(*)::int FROM orders'), result.orders);
    assert.equal(await scalar(`SELECT count(*)::int FROM orders o JOIN users u ON u.id=o.user_id
      WHERE u.created_at>o.created_at OR o.total_minor<>o.subtotal_minor+o.delivery_minor
      OR o.subtotal_minor<>(SELECT sum(i.quantity*i.unit_price_minor) FROM order_items i WHERE i.order_id=o.id)
      OR NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.amount_minor=o.total_minor)`), 0);
    assert.equal(await scalar('SELECT quantity FROM inventory WHERE variant_id=$1', [variantId]), 123);
  });
  await t.test('an insertion error rolls back users, children and the completion marker', async () => {
    await owner.query(`CREATE FUNCTION simulation_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'intentional insertion failure'; END $$;
      CREATE TRIGGER simulation_test_fail BEFORE INSERT ON order_items FOR EACH ROW EXECUTE FUNCTION simulation_test_fail()`);
    const before = await scalar('SELECT count(*)::int FROM users');
    try { await assert.rejects(generateDay(worker, config, '2026-09-02'), /intentional insertion failure/); }
    finally { await owner.query('DROP TRIGGER simulation_test_fail ON order_items; DROP FUNCTION simulation_test_fail()'); }
    assert.equal(await scalar('SELECT count(*)::int FROM users'), before);
    assert.equal(await scalar("SELECT count(*)::int FROM simulation.runs WHERE business_date='2026-09-02'"), 0);
  });
  await t.test('older orders ship, deliver, expire or receive matching completed refunds', async () => {
    await generateDay(worker, config, '2026-09-02');
    assert.ok(await scalar("SELECT count(*)::int FROM orders WHERE status='shipped'") > 0);
    await generateDay(worker, config, '2026-09-04');
    assert.ok(await scalar("SELECT count(*)::int FROM orders WHERE status='delivered'") > 0);
    assert.ok(await scalar("SELECT count(*)::int FROM orders WHERE status='expired'") > 0);
    assert.ok(await scalar("SELECT count(*)::int FROM order_cancellations WHERE status='completed'") > 0);
    assert.equal(await scalar(`SELECT count(*)::int FROM order_cancellations c JOIN orders o ON o.id=c.order_id
      JOIN payments p ON p.id=c.payment_id WHERE o.status<>'cancelled' OR c.amount_minor<>p.amount_minor
      OR c.created_at<p.created_at OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.cancelled_quantity<>i.quantity)`), 0);
  });
  await worker.end(); worker = null;
  await t.test('catch-up fills a gap and rejects present or pre-start dates', async () => {
    await generate(config, {}, new Date('2026-09-05T12:00:00Z'));
    assert.equal(await scalar('SELECT count(*)::int FROM simulation.runs'), 4);
    await assert.rejects(generate(config, { date: '2026-09-05' }, new Date('2026-09-05T12:00:00Z')), /before today/);
    await assert.rejects(generate(config, { date: '2026-08-31' }, new Date('2026-09-05T12:00:00Z')), /on\/after/);
  });
  await t.test('subsequent lifecycle jobs preserve orders edited outside the simulator', async () => {
    worker = await connect(config);
    await generateDay(worker, config, '2026-09-05');
    const id = await scalar("SELECT order_id FROM simulation.orders WHERE business_date='2026-09-05' AND scenario='delivered' LIMIT 1");
    await owner.query('UPDATE orders SET updated_at=clock_timestamp() WHERE id=$1', [id]);
    await generateDay(worker, config, '2026-09-06');
    assert.equal(await scalar('SELECT status FROM orders WHERE id=$1', [id]), 'paid');
    await worker.end(); worker = null;
  });

  // Add real application activity referencing a synthetic purchase.
  const protectedOrder = await scalar("SELECT id FROM orders WHERE status='delivered' ORDER BY id LIMIT 1");
  const reviewedItem = await scalar('SELECT id FROM order_items WHERE order_id=$1 LIMIT 1', [protectedOrder]);
  await owner.query(`INSERT INTO reviews(id,product_id,user_id,order_item_id,rating,body)
    VALUES ($1,$2,$3,$4,5,'Keep this existing application activity')`, [randomUUID(), productId, baselineUser, reviewedItem]);
  const protectedUser = await scalar('SELECT user_id FROM simulation.users WHERE NOT is_operator ORDER BY user_id LIMIT 1');
  await owner.query(`INSERT INTO sessions(id,user_id,created_at,expires_at) VALUES ($1,$2,now(),now()+interval '1 day')`,
    [randomUUID(), protectedUser]);
  const extraItemOrder = await scalar("SELECT id FROM orders WHERE status='delivered' AND id<>$1 ORDER BY id LIMIT 1", [protectedOrder]);
  const externalItem = randomUUID();
  await owner.query(`INSERT INTO order_items(id,order_id,product_id,product_variant_id,product_name,sku,quantity,unit_price_minor)
    VALUES ($1,$2,$3,$4,'External item','TEST-1',1,19900)`, [externalItem, extraItemOrder, productId, variantId]);
  const untrackedOrder = randomUUID();
  await owner.query(`INSERT INTO orders(id,user_id,status,currency,subtotal_minor,delivery_minor,total_minor,
    delivery_address,idempotency_key,request_hash,expires_at,created_at,updated_at)
    VALUES ($1,$2,'expired','SEK',0,0,0,'{}','existing-order','existing-hash',now(), '2025-01-01','2025-01-01')`,
  [untrackedOrder, baselineUser]);

  await t.test('cleanup preview restores all records and metadata', async () => {
    const before = await scalar('SELECT count(*)::int FROM orders');
    const result = await cleanup(config, { dryRun: true }, new Date('2027-01-01T12:00:00Z'));
    assert.ok(result.orders > 0);
    assert.equal(await scalar('SELECT count(*)::int FROM orders'), before);
  });
  await t.test('monthly cleanup deletes only expired owned records, protects real references and preserves rerun markers', async () => {
    const result = await cleanup({ ...config, batchSize: 13 }, {}, new Date('2027-01-01T12:00:00Z'));
    assert.ok(result.orders > 0);
    assert.ok(result.users > 0);
    assert.equal(await scalar('SELECT count(*)::int FROM orders WHERE id=$1', [protectedOrder]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM orders WHERE id=$1', [extraItemOrder]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM order_items WHERE id=$1', [externalItem]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM orders WHERE id=$1', [untrackedOrder]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM users WHERE id=$1', [baselineUser]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM users WHERE id=$1', [protectedUser]), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM reviews'), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM sessions'), 1);
    assert.equal(await scalar('SELECT count(*)::int FROM simulation.runs'), 6);
    worker = await connect(config);
    assert.equal((await generateDay(worker, config, '2026-09-01')).skipped, true);
    await worker.end(); worker = null;
    assert.equal((await cleanup(config, {}, new Date('2027-01-01T12:00:00Z'))).orders, 0);
    assert.equal(await scalar('SELECT quantity FROM inventory WHERE variant_id=$1', [variantId]), 123);
  });
  await t.test('retention keeps recent simulated orders; runtime role cannot write the catalog or inventory', async () => {
    worker = await connect(config);
    const result = await generateDay(worker, config, '2026-12-30');
    await worker.end(); worker = null;
    await cleanup(config, {}, new Date('2027-01-01T12:00:00Z'));
    assert.equal(await scalar("SELECT count(*)::int FROM simulation.orders WHERE business_date='2026-12-30'"), result.orders);
    assert.equal(await scalar("SELECT has_table_privilege('shoply_simulator','inventory','UPDATE')"), false);
    assert.equal(await scalar("SELECT has_table_privilege('shoply_simulator','products','UPDATE')"), false);
  });
});
