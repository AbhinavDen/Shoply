import app from './app.js';
import { env } from './config/env.js';
import { connectDB, pool } from './db/db.js';
import { startOrderExpiryScheduler } from './modules/orders/index.js';
import { closeEmailQueue } from './shared/queues/email.queue.js';

try {
  await connectDB();
  const stopOrderExpiryScheduler = startOrderExpiryScheduler();
  const server = app.listen(env.port, '127.0.0.1', () => {
    console.log(`API running at http://localhost:${env.port}`);
  });

  server.on('error', async (error) => {
    console.error('Server failed:', error.message);
    await stopOrderExpiryScheduler();
    await closeEmailQueue();
    await pool.end();
    process.exit(1);
  });

  function shutdown() {
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    server.close(async () => {
      await stopOrderExpiryScheduler();
      await closeEmailQueue();
      await pool.end();
      process.exit(0);
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error('Startup failed:', error.message);
  await closeEmailQueue();
  await pool.end();
  process.exit(1);
}
