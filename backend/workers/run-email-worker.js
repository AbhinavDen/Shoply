import { startEmailWorker } from './email.worker.js';

try {
  const { worker, close } = startEmailWorker();
  worker.on('ready', () => console.log('Email worker ready; listening on the email queue.'));

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    console.log('Email worker stopping; waiting for active delivery.');
    const timeout = setTimeout(() => {
      console.error('Email worker shutdown timed out.');
      process.exit(1);
    }, 30_000);
    timeout.unref();

    try {
      await close();
      console.log('Email worker stopped.');
    } catch {
      console.error('Email worker shutdown failed.');
      process.exitCode = 1;
    } finally {
      clearTimeout(timeout);
    }
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch {
  console.error('Email worker startup failed.');
  process.exitCode = 1;
}
