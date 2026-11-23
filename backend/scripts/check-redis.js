import { once } from 'node:events';
import { createProducerConnection, createWorkerConnection } from '../config/redis.js';

const connections = [];
let timeout;
try {
  await Promise.race([
    (async () => {
      for (const [role, create] of [['producer', createProducerConnection], ['worker', createWorkerConnection]]) {
        const connection = create();
        connections.push(connection);
        if (connection.status !== 'ready') await once(connection, 'ready');
        if (await connection.ping() !== 'PONG') throw new Error('Unexpected Redis response.');
        console.log(`Redis ${role} connection: PONG`);
      }
    })(),
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Redis check timed out.')), 10_000); }),
  ]);
} catch {
  console.error('Redis check failed. Check your configuration and Redis container.');
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  for (const connection of connections) connection.disconnect();
}
