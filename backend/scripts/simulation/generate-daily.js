import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import argon2 from 'argon2';
import { connect, dateInStockholm, localTime, parseArgs, randomNumber, readConfig,
  reportFailure, shiftDate, stableId, transaction } from './common.js';

const addressSnapshot = (user) => ({ recipientName: 'Simulation Shopper', phoneNumber: '+46700000000',
  addressLine1: 'Simulation Street 1', addressLine2: '', postalCode: '11122', city: 'Stockholm',
  countryCode: 'SE', simulationUserId: user.user_id });

async function ensureOperator(client, date, passwordHash) {
  const { rows: [existing] } = await client.query(`SELECT s.user_id,u.role,u.email FROM simulation.users s
    JOIN users u ON u.id=s.user_id WHERE s.is_operator`);
  if (existing) {
    if (existing.role !== 'admin' || existing.email !== 'operator@shoply-simulation.invalid') {
      throw new Error('Simulation operator was changed externally; restore it before generating more data.');
    }
    return existing.user_id;
  }
  const id = stableId('operator');
  await client.query(`INSERT INTO users(id, first_name, last_name, phone_number, email, password_hash, role, created_at, updated_at)
    VALUES ($1,'Simulation','Operator','+46700000000','operator@shoply-simulation.invalid',$2,'admin',$3,$3)`,
  [id, passwordHash, localTime(date)]);
  await client.query('INSERT INTO simulation.users(user_id,is_operator) VALUES ($1,true)', [id]);
  return id;
}

async function addUsers(client, config, date, passwordHash) {
  for (let i = 0; i < config.users; i++) {
    const id = stableId(`user:${date}:${i}`);
    const addressId = stableId(`address:${date}:${i}`);
    const created = localTime(date, 1, i % 60);
    await client.query(`INSERT INTO users(id,first_name,last_name,phone_number,email,password_hash,created_at,updated_at)
      VALUES ($1,'Simulation','Shopper','+46700000000',$2,$3,$4,$4)`,
    [id, `shopper-${id}@shoply-simulation.invalid`, passwordHash, created]);
    await client.query(`INSERT INTO addresses(id,user_id,recipient_name,phone_number,address_line1,postal_code,city,created_at,updated_at)
      VALUES ($1,$2,'Simulation Shopper','+46700000000','Simulation Street 1','11122','Stockholm',$3,$3)`,
    [addressId, id, created]);
    await client.query('INSERT INTO simulation.users(user_id,address_id,business_date) VALUES ($1,$2,$3)', [id, addressId, date]);
  }
}

export async function advanceOrders(client, date, operator) {
  const { rows } = await client.query(`SELECT s.*,s.business_date::text AS business_date,o.status,o.total_minor,o.created_at FROM simulation.orders s
    JOIN orders o ON o.id=s.order_id WHERE o.status IN ('paid','shipped')
    AND o.updated_at=s.last_updated_at AND s.business_date < $1 ORDER BY s.business_date,s.order_id
    FOR UPDATE OF o`, [date]);
  let updated = 0;
  for (const order of rows) {
    let updatedAt;
    if (order.scenario === 'cancelled' && order.status === 'paid') {
      updatedAt = localTime(shiftDate(order.business_date, 1), 12);
      await client.query(`INSERT INTO order_cancellations
        (id,order_id,payment_id,amount_minor,currency,action,status,provider_reversal_id,provider_status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,'SEK','refund','completed',$5,'SIMULATED',$6,$6)`,
      [order.cancellation_id, order.order_id, order.payment_id, order.total_minor,
        `sim-refund-${order.order_id}`, updatedAt]);
      await client.query("UPDATE order_items SET cancelled_quantity=quantity WHERE order_id=$1", [order.order_id]);
      await client.query(`UPDATE orders SET status='cancelled',cancel_reason='SIMULATED cancellation',updated_at=$2 WHERE id=$1`,
        [order.order_id, updatedAt]);
    } else if (order.scenario === 'delivered') {
      const deliveryDate = shiftDate(order.business_date, 3);
      const shipped = localTime(shiftDate(order.business_date, 1), 14);
      const delivered = date >= deliveryDate ? localTime(deliveryDate, 16) : null;
      updatedAt = delivered || shipped;
      if (order.status === 'shipped' && !delivered) continue;
      await client.query(`UPDATE orders SET status=$2, shipping_carrier='SIMULATED', tracking_number=$3,
        shipped_at=$4,shipped_by=$5,shipment_version=1,delivered_at=$6,
        delivered_by=CASE WHEN $6::timestamptz IS NULL THEN NULL ELSE $5::uuid END,updated_at=$7 WHERE id=$1`,
      [order.order_id, delivered ? 'delivered' : 'shipped', `sim-${order.order_id}`, shipped, operator, delivered, updatedAt]);
    } else continue;
    await client.query('UPDATE simulation.orders SET last_updated_at=$2 WHERE order_id=$1', [order.order_id, updatedAt]);
    updated++;
  }
  return updated;
}

export async function generateDay(client, config, date, { dryRun = false } = {}) {
  return transaction(client, dryRun, async () => {
    const { rows: [existing] } = await client.query('SELECT 1 FROM simulation.runs WHERE business_date=$1', [date]);
    if (existing) return { date, skipped: true };
    const { rows: catalog } = await client.query(`SELECT v.id,v.product_id,v.sku,v.price_minor,p.name
      FROM product_variants v JOIN products p ON p.id=v.product_id
      WHERE v.active AND p.status='active' AND v.price_minor BETWEEN 1 AND 10000000
      ORDER BY v.id`);
    if (!catalog.length) throw new Error('No active, positively priced catalog variants available.');
    // Unknown random password, never logged or saved; no auth/session/email modules are imported.
    const passwordHash = await argon2.hash(randomBytes(32), { type: argon2.argon2id,
      memoryCost: 19456, timeCost: 2, parallelism: 1 });
    const key = `${config.seed}:${date}`;
    const orderCount = Math.max(1, Math.round(config.orders * (0.8 + randomNumber(`${key}:volume`) * 0.4)));
    await client.query('INSERT INTO simulation.runs(business_date,seed,new_users,new_orders) VALUES ($1,$2,$3,$4)',
      [date, config.seed, config.users, orderCount]);
    const operator = await ensureOperator(client, date, passwordHash);
    await addUsers(client, config, date, passwordHash);
    const { rows: users } = await client.query(`SELECT s.user_id FROM simulation.users s JOIN users u ON u.id=s.user_id
      WHERE NOT s.is_operator AND s.business_date <= $1 AND u.role='customer'
      AND u.email LIKE '%@shoply-simulation.invalid'
      ORDER BY s.business_date DESC,s.user_id LIMIT 1000`, [date]);
    for (let i = 0; i < orderCount; i++) {
      const orderKey = `${key}:order:${i}`;
      const orderId = stableId(`order:${date}:${i}`);
      const paymentId = stableId(`payment:${date}:${i}`);
      const cancellationId = stableId(`cancellation:${date}:${i}`);
      const user = users[Math.floor(randomNumber(`${orderKey}:user`) * users.length)];
      const created = localTime(date, 8 + Math.floor(randomNumber(`${orderKey}:hour`) * 12),
        Math.floor(randomNumber(`${orderKey}:minute`) * 60));
      const outcome = randomNumber(`${orderKey}:outcome`);
      const scenario = outcome < 0.06 ? 'expired' : outcome < 0.10 ? 'cancelled' : 'delivered';
      const updated = new Date(created.getTime() + (scenario === 'expired' ? 15 : 2) * 60000);
      const itemCount = 1 + Math.floor(randomNumber(`${orderKey}:items`) * 3);
      const items = Array.from({ length: itemCount }, (_, j) => {
        // Squaring weights a stable subset of the catalog more heavily.
        const variant = catalog[Math.floor(randomNumber(`${orderKey}:variant:${j}`) ** 2 * catalog.length)];
        return { ...variant, itemId: stableId(`item:${date}:${i}:${j}`),
          quantity: randomNumber(`${orderKey}:quantity:${j}`) < 0.8 ? 1 : 2 };
      });
      const subtotal = items.reduce((sum, item) => sum + item.price_minor * item.quantity, 0);
      const delivery = subtotal >= 50000 ? 0 : 4900;
      const total = subtotal + delivery;
      await client.query(`INSERT INTO orders(id,user_id,status,currency,subtotal_minor,delivery_minor,total_minor,
        delivery_address,idempotency_key,request_hash,expires_at,created_at,updated_at)
        VALUES ($1,$2,$3,'SEK',$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12)`,
      [orderId, user.user_id, scenario === 'expired' ? 'expired' : 'paid', subtotal, delivery, total,
        JSON.stringify(addressSnapshot(user)), `simulation:${orderId}`, stableId(`request:${orderId}`),
        new Date(created.getTime() + 15 * 60000), created, updated]);
      for (const item of items) {
        await client.query(`INSERT INTO order_items(id,order_id,product_id,product_variant_id,product_name,sku,quantity,unit_price_minor)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [item.itemId, orderId, item.product_id, item.id, item.name, item.sku, item.quantity, item.price_minor]);
      }
      const paymentTime = new Date(created.getTime() + 2 * 60000);
      await client.query(`INSERT INTO payments(id,order_id,idempotency_key,request_hash,amount_minor,currency,
        status,provider_transaction_id,provider_status,failure_code,created_at,updated_at)
        VALUES ($1,$2,$1,$3,$4,'SEK',$5,$6,'SIMULATED',$7,$8,$8)`,
      [paymentId, orderId, stableId(`payment-request:${orderId}`), total,
        scenario === 'expired' ? 'declined' : 'succeeded', scenario === 'expired' ? null : `sim-pay-${orderId}`,
        scenario === 'expired' ? 'SIMULATED_DECLINE' : null, paymentTime]);
      await client.query(`INSERT INTO simulation.orders
        (order_id,business_date,payment_id,cancellation_id,item_ids,scenario,last_updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [orderId, date, paymentId, cancellationId, items.map((item) => item.itemId), scenario, updated]);
    }
    const advancedOrders = await advanceOrders(client, date, operator);
    await client.query('UPDATE simulation.runs SET completed_at=clock_timestamp() WHERE business_date=$1', [date]);
    return { date, users: config.users, orders: orderCount, advancedOrders, dryRun };
  });
}

export async function generate(config, options = {}, now = new Date()) {
  const yesterday = shiftDate(dateInStockholm(now), -1);
  if (options.date && (options.date < config.startDate || options.date > yesterday)) {
    throw new Error('Requested date must be on/after SIMULATION_START_DATE and before today in Stockholm.');
  }
  const client = await connect(config);
  try {
    const { rows } = await client.query('SELECT business_date::text AS date FROM simulation.runs');
    const completed = new Set(rows.map(({ date }) => date));
    const dates = [];
    for (let date = options.date || config.startDate; date <= (options.date || yesterday); date = shiftDate(date, 1)) {
      if (!completed.has(date)) dates.push(date);
    }
    if (dates.length > config.maxDays) throw new Error(`Backlog exceeds ${config.maxDays} days. Use explicit --date batches or increase SIMULATION_MAX_CATCHUP_DAYS.`);
    for (const date of dates) console.log(JSON.stringify({ event: 'generated', ...await generateDay(client, config, date, options) }));
    if (!dates.length) console.log(JSON.stringify({ event: 'generation_up_to_date' }));
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await generate(readConfig(), parseArgs(process.argv.slice(2), ['date'])); }
  catch (error) { reportFailure(error); }
}
