import { Queue } from 'bullmq';
import { createProducerConnection } from '../../config/redis.js';
import { env } from '../../config/env.js';

export const EMAIL_QUEUE_NAME = 'email';

// A lazy producer API: callers can add jobs without opening Redis on import.
export const emailQueue = {
  add(name, data, options) {
    return getEmailQueue().add(name, data, options);
  },
};

let queue;
let connection;

// Reuse one producer queue per process; importing this file opens no connections.
export function getEmailQueue() {
  if (!queue) {
    connection = createProducerConnection();
    // queue = new Queue(EMAIL_QUEUE_NAME, { connection }); // Previous defaults.
    queue = new Queue(EMAIL_QUEUE_NAME, {
      connection,
      prefix: env.emailQueuePrefix,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: true,
        removeOnFail: {
          age: 24 * 60 * 60,
          count: 100,
        },
      },
    });
    queue.on('error', () => console.error('Email queue connection error.'));
  }
  return queue;
}

// Call after producers have stopped adding jobs, during process shutdown.
export async function closeEmailQueue() {
  if (!queue) return;

  try {
    await queue.close();
  } finally {
    // BullMQ does not own the Redis connection we supplied.
    connection.disconnect();
    queue = undefined;
    connection = undefined;
  }
}
