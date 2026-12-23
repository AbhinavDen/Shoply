import { emailQueue } from './queues/email.queue.js';
import { env } from '../config/env.js';

// These alerts follow committed changes; failure must not undo a successful action.
export async function queueNotification(name, data) {
  if (env.publicDemo) return false;
  try {
    await emailQueue.add(name, data);
    return true;
  } catch {
    console.error('Notification could not be queued.');
    return false;
  }
}
