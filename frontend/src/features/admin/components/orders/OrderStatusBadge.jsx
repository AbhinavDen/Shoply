import { orderStatuses, paymentStatuses } from '../../utils/adminOrders';

export function OrderStatusBadge({ status, payment = false }) {
  const labels = payment ? paymentStatuses : orderStatuses;
  return <span className={`admin-order-badge admin-order-badge-${status}`}>{labels[status] || status}</span>;
}
