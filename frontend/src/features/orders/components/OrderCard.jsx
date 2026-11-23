import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { ProductImage } from '../../../components/ui/ProductImage';
import { formatCurrency } from '../../../utils/formatCurrency';

const statusLabels = {
  pending_payment: 'Awaiting payment', paid: 'Payment confirmed', confirmed: 'Order confirmed',
  shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired',
};

export function OrderCard({ order }) {
  const receiptAvailable = ['paid', 'confirmed', 'shipped', 'delivered'].includes(order.status);
  return <article className="order-history-card" aria-labelledby={`order-${order.id}`}>
    <header className="order-history-meta">
      <div><span>Order placed</span><time dateTime={order.createdAt}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(order.createdAt))}</time></div>
      <div><span>Total</span><strong>{formatCurrency(order.totalMinor)}</strong></div>
      <div><span>Ship to</span><strong>{order.deliveryAddress.recipientName}</strong></div>
      <div className="order-history-reference"><span>Order #{order.id.slice(0, 8).toUpperCase()}</span><div>
        {receiptAvailable ? <Link to={`/checkout/success/${order.id}`}>View order information</Link>
          : <Button variant="text" disabled title="Coming soon">View order information</Button>}
        <Button variant="text" disabled title="Coming soon">Invoice</Button>
      </div></div>
    </header>
    <div className="order-history-body">
      <h2 id={`order-${order.id}`} className={order.status === 'cancelled' || order.status === 'expired' ? 'order-status-muted' : ''}>{statusLabels[order.status] || 'Order recorded'}</h2>
      {order.status === 'cancelled' && <p className="order-history-note">This order has been cancelled.</p>}
      {order.status === 'expired' && <p className="order-history-note">The payment window for this order has ended.</p>}
      <div className="order-history-content"><ul className="order-history-items">{order.items.map((item) => <li key={item.id}>
        <div className="order-history-image"><ProductImage image={item.image} name={item.name} /></div>
        <div><h3>{item.name}</h3>{item.options?.description && <p>{item.options.description}</p>}
          <p>Qty {item.quantity} <span aria-hidden="true">·</span> {formatCurrency(item.unitPriceMinor)} each</p></div>
      </li>)}</ul>
      <div className="order-history-actions" aria-label="Future order actions">
        <Button disabled title="Coming soon">Get product support</Button>
        <Button disabled title="Coming soon">Leave seller feedback</Button>
        <Button disabled title="Coming soon">Write a product review</Button>
        <span>These options are coming soon.</span>
      </div></div>
    </div>
  </article>;
}
