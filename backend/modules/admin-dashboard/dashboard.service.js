import { getAdminOrderOverview } from '../orders/index.js';
import { getAdminProductOverview } from '../products/index.js';
import { getAdminPaymentOverview } from '../payments/index.js';
import { reportingPeriod } from './dashboard.repository.js';

export async function getDashboard(days) {
  const period = await reportingPeriod(days);
  const [orders, products, payments] = await Promise.all([
    getAdminOrderOverview(period), getAdminProductOverview(), getAdminPaymentOverview(period),
  ]);
  return { period: { days, ...period, timezone: 'Europe/Stockholm' }, orders, products, payments };
}
