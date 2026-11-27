import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { ProductImage } from '../../../components/ui/ProductImage';
import { Icon } from '../../../components/ui/Icon';
import { formatCurrency } from '../../../utils/formatCurrency';
import { CancelOrderDialog } from './CancelOrderDialog';

const statusLabels = {
  pending_payment: 'Awaiting payment', paid: 'Payment confirmed', confirmed: 'Order confirmed',
  shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired',
};

export function OrderCard({ order }) {
  const receiptAvailable = ['paid', 'confirmed', 'shipped', 'delivered'].includes(order.status);
  return <article className={`order-history-card${order.status === 'cancelled' ? ' order-history-card-cancelled' : ''}`} aria-labelledby={`order-${order.id}`}>
    <header className="order-history-meta">
      <div><span>Order placed</span><time dateTime={order.createdAt}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(order.createdAt))}</time></div>
      <div><span>Total</span><strong>{formatCurrency(order.totalMinor)}</strong></div>
      <div><span>Ship to</span><strong>{order.deliveryAddress.recipientName}</strong></div>
      <div className="order-history-reference"><div className="order-history-number"><span>Order #{order.id.slice(0, 8).toUpperCase()}</span>
        {order.status === 'cancelled' && <h2 id={`order-${order.id}`} className="order-status-badge"><Icon name="close" />{statusLabels.cancelled}</h2>}
      </div><div>
        {receiptAvailable ? <Link to={`/checkout/success/${order.id}`}>View order information</Link>
          : <Button variant="text" disabled title="Coming soon">View order information</Button>}
        <Button variant="text" disabled title="Coming soon">Invoice</Button>
      </div></div>
    </header>
    <div className="order-history-body">
      {order.status !== 'cancelled' && <h2 id={`order-${order.id}`} className={order.status === 'expired' ? 'order-status-muted' : ''}>{statusLabels[order.status] || 'Order recorded'}</h2>}
      {order.status === 'expired' && <p className="order-history-note">The payment window for this order has ended.</p>}
      <div className="order-history-content"><ul className="order-history-items">{order.items.map((item) => <li key={item.id}>
        <div className="order-history-image"><ProductImage image={item.image} name={item.name} /></div>
        <div><h3>{item.name}</h3>{item.options?.description && <p>{item.options.description}</p>}
          <p>Qty {item.quantity} <span aria-hidden="true">·</span> {formatCurrency(item.unitPriceMinor)} each</p></div>
      </li>)}</ul>
      <div className="order-history-actions" aria-label="Order actions">
        {order.status === 'cancelled' ? <Link className="button order-cancellation-details" to={`/account/orders/${order.id}/cancelled`}>
          View cancellation details<Icon name="back" className="order-details-arrow" />
        </Link> : <>
          {['pending_payment', 'paid', 'confirmed'].includes(order.status) && <CancelOrderDialog order={order} />}
          {order.status !== 'expired' && <>
            <Link className="button" to={`/account/orders/${order.id}/track`}>Track order</Link>
            <Button disabled title="Coming soon">Write a product review</Button>
            <span>Reviews are coming soon.</span>
          </>}
        </>}
      </div></div>
    </div>
  </article>;
}
