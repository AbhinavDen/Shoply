import Redis from 'ioredis';
import { env } from './env.js';

function createConnection(role) {
  const { host, port, username, password, db } = env.redis;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535
    || !Number.isInteger(db) || db < 0) {
    throw new Error('Configure REDIS_HOST and a valid REDIS_PORT in .env.');
  }

  const producer = role === 'producer';
  const connection = new Redis({
    host,
    port,
    username,
    password,
    db,
    connectTimeout: 5000,
    // Request handlers should fail promptly; workers should wait for recovery.
    maxRetriesPerRequest: producer ? 1 : null,
    enableOfflineQueue: !producer,
    ...(producer && { commandTimeout: 5000 }),
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
  });
  connection.on('error', () => console.error(`Redis ${role} connection error.`));
  return connection;
}

// Each caller owns the connection and must close it when finished.
// Importing this module alone does not open any connections.
export const createProducerConnection = () => createConnection('producer');
export const createWorkerConnection = () => createConnection('worker');
