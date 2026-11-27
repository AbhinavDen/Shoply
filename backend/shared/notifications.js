import { emailQueue } from './queues/email.queue.js';

// These alerts follow committed changes; failure must not undo a successful action.
export async function queueNotification(name, data) {
  try {
    await emailQueue.add(name, data);
    return true;
  } catch {
    console.error('Notification could not be queued.');
    return false;
  }
}
