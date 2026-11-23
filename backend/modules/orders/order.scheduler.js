import { expirePendingOrders } from './order.service.js';
import { orderExpiryIntervalMs } from './order.constants.js';

export function startOrderExpiryScheduler() {
  let running;
  const timer = setInterval(() => {
    if (running) return;
    running = expirePendingOrders()
      .catch((error) => {
        console.error('Order expiry sweep failed:', error.code || error.name);
      })
      .finally(() => { running = undefined; });
  }, orderExpiryIntervalMs);
  timer.unref();

  return async function stopOrderExpiryScheduler() {
    clearInterval(timer);
    await running;
  };
}
