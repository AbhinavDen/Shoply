import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { env } from '../config/env.js';
import { migrate } from '../db/migrate.js';
import { pool } from '../db/db.js';

test('an up-to-date database can verify migrations without schema writes', async (t) => {
  const schema = `migrations_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Pool(env.db);
  await admin.query(`CREATE SCHEMA ${schema}`);
  const database = new pg.Pool({ ...env.db, options: `-c search_path=${schema}` });
  const reader = new pg.Pool({ ...env.db,
    options: `-c search_path=${schema} -c default_transaction_read_only=on` });
  t.after(async () => {
    await reader.end();
    await database.end();
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  await migrate(database);
  const before = (await database.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  assert.ok(before.length > 0);
  await migrate(reader);
  assert.deepEqual((await database.query('SELECT * FROM schema_migrations ORDER BY name')).rows, before);

  // Pending work must still fail rather than being silently marked as applied.
  await database.query('DELETE FROM schema_migrations WHERE name = $1', [before.at(-1).name]);
  await assert.rejects(migrate(reader), { code: '25006' });
  assert.equal((await database.query('SELECT count(*)::int AS count FROM schema_migrations')).rows[0].count,
    before.length - 1);
});
