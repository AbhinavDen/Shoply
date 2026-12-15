import { createHash } from 'node:crypto';
import pg from 'pg';

export const zone = 'Europe/Stockholm';
const dayMs = 86400000;

export function dateInStockholm(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function validateDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || !Number.isFinite(Date.parse(`${value}T00:00:00Z`))
      || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new Error('Expected a real calendar date in YYYY-MM-DD format.');
  }
  return value;
}

export function shiftDate(value, days) {
  return new Date(Date.parse(`${validateDate(value)}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
}

// Resolve local time through Intl, including Stockholm's 23/25-hour DST days.
export function localTime(date, hour = 0, minute = 0) {
  validateDate(date);
  const desired = Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * 60000;
  let guess = desired;
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(format.formatToParts(new Date(guess)).map(({ type, value }) => [type, value]));
    const represented = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    guess += desired - represented;
  }
  return new Date(guess);
}

export function stableId(key) {
  const bytes = createHash('sha256').update(`shoply-simulation-v1:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function randomNumber(key) {
  return createHash('sha256').update(key).digest().readUInt32BE(0) / 4294967296;
}

function integer(env, key, fallback, min, max) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} must be ${min}–${max}.`);
  return value;
}

export function readConfig(env = process.env) {
  if (env.SIMULATION_ENABLED !== 'true') throw new Error('Set SIMULATION_ENABLED=true explicitly.');
  if (env.SIMULATION_DB_NAME !== 'shoply_bi') throw new Error('Simulation is restricted to SIMULATION_DB_NAME=shoply_bi.');
  for (const key of ['SIMULATION_DB_HOST', 'SIMULATION_DB_USER', 'SIMULATION_DB_PASSWORD', 'SIMULATION_SEED']) {
    if (!env[key]?.trim()) throw new Error(`Missing ${key}. No application credentials are inherited.`);
  }
  return {
    database: { host: env.SIMULATION_DB_HOST, port: integer(env, 'SIMULATION_DB_PORT', 5433, 1, 65535),
      database: env.SIMULATION_DB_NAME, user: env.SIMULATION_DB_USER, password: env.SIMULATION_DB_PASSWORD,
      connectionTimeoutMillis: 5000, application_name: 'shoply-simulation' },
    seed: env.SIMULATION_SEED,
    startDate: validateDate(env.SIMULATION_START_DATE),
    users: integer(env, 'SIMULATION_USERS_PER_DAY', 10, 1, 100),
    orders: integer(env, 'SIMULATION_ORDERS_PER_DAY', 100, 1, 1000),
    retentionDays: integer(env, 'SIMULATION_RETENTION_DAYS', 90, 30, 365),
    maxDays: integer(env, 'SIMULATION_MAX_CATCHUP_DAYS', 31, 1, 366),
    batchSize: integer(env, 'SIMULATION_CLEANUP_BATCH_SIZE', 100, 1, 500),
  };
}

export function parseArgs(args, allowed = []) {
  const result = { dryRun: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') result.dryRun = true;
    else if (args[i] === '--date' && allowed.includes('date') && args[i + 1]) result.date = validateDate(args[++i]);
    else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  return result;
}

export async function connect(config) {
  const client = new pg.Client(config.database);
  try {
    await client.connect();
    await client.query("SET search_path = public, pg_catalog");
    await client.query("SET statement_timeout = '60s'");
    await client.query("SET lock_timeout = '5s'");
    const { rows: [state] } = await client.query(`SELECT current_database() AS database,
      to_regclass('simulation.runs') AS installed,
      pg_try_advisory_lock(8103403) AS locked`);
    if (state.database !== 'shoply_bi') throw new Error('Unexpected database; refusing simulation.');
    if (!state.installed) throw new Error('Install simulation/schema.sql as the database owner first.');
    if (!state.locked) throw new Error('Another simulation or cleanup process is running.');
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}

export async function transaction(client, dryRun, work) {
  await client.query('BEGIN');
  try {
    const result = await work();
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

// PostgreSQL errors can contain customer data in DETAIL; log only codes on failure.
export function reportFailure(error) {
  console.error(JSON.stringify({ event: 'simulation_failed', error: error.code || error.message }));
  process.exitCode = 1;
}
