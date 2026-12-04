import { Worker } from 'bullmq';
import { createWorkerConnection } from '../config/redis.js';
import { EMAIL_QUEUE_NAME } from '../shared/queues/email.queue.js';
import { processEmailJob } from './email.processor.js';
import { env } from '../config/env.js';

export function startEmailWorker() {
  const connection = createWorkerConnection();
  const worker = new Worker(EMAIL_QUEUE_NAME, processEmailJob, {
    connection,
    prefix: env.emailQueuePrefix,
    concurrency: 1,
  });

  worker.on('error', () => console.error('Email worker error.'));
  worker.on('failed', () => console.error('Email job failed.'));

  async function close() {
    try {
      // Stop taking new jobs and wait for the current delivery to finish.
      await worker.close();
    } finally {
      connection.disconnect();
    }
  }

  return { worker, close };
}
