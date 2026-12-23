import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { env } from '../config/env.js';
import { pool } from '../db/db.js';
import { demoAccounts } from '../modules/auth/demo-accounts.js';
import { seedProducts } from './seed-products.js';

if (!env.publicDemo) throw new Error('Public demo seeding requires PUBLIC_DEMO_ENABLED=true.');

try {
  const productCount = await seedProducts(pool, { publicDemo: true });
  for (const [role, account] of Object.entries(demoAccounts)) {
    const passwordHash = await argon2.hash(randomBytes(32));
    await pool.query(
      `INSERT INTO users (id, email, first_name, last_name, phone_number, role, password_hash, email_verified_at)
       VALUES ($1, $2, $3, $4, '+46700000000', $5, $6, now())
       ON CONFLICT (id) DO NOTHING`,
      [account.id, account.email, account.firstName, account.lastName, role, passwordHash],
    );
    const { rowCount } = await pool.query('SELECT 1 FROM users WHERE id = $1 AND email = $2 AND role = $3', [account.id, account.email, role]);
    if (!rowCount) throw new Error(`The ${role} demo identity does not match the database.`);
  }
  console.log(`Public demo is ready. Added ${productCount} products.`);
} finally {
  await pool.end();
}
