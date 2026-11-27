import { Link, useLocation, useParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useAdminOrder } from '../../hooks/useAdminOrders';
import { customerName, orderDate, orderReference } from '../../utils/adminOrders';
import { OrderStatusBadge } from './OrderStatusBadge';
import { AdminOrderShipment } from './AdminOrderShipment';
import './admin-orders.css';

export function AdminOrderDetails() {
  const { orderId } = useParams();
  const { search } = useLocation();
  const query = useAdminOrder(orderId);
  const back = <Link className="admin-order-back" to={`/admin/orders${search}`}><Icon name="back" />Back to orders</Link>;
  if (query.isPending) return <main className="admin-orders">{back}<p role="status">Loading order…</p></main>;
  if (query.isError) return <main className="admin-orders">{back}<section className="admin-orders-panel admin-orders-state" role="alert">
    <Icon name="info" /><h1>{query.error.status === 404 ? 'Order not found' : 'We couldn’t load this order'}</h1><p>{query.error.message}</p>{query.error.status !== 404 && <Button onClick={() => query.refetch()} loading={query.isFetching}>Try again</Button>}
  </section></main>;
  const { order } = query.data;
  const address = order.deliveryAddress;
  return <main className="admin-orders">
    {back}
    <header className="admin-orders-heading"><div><span className="admin-orders-eyebrow">Order details</span><h1>Order {orderReference(order.id)}</h1><p className="muted">Placed <time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time><span className="admin-order-full-id">{order.id}</span></p></div><OrderStatusBadge status={order.status} /></header>
    <div className="admin-order-detail-columns"><div className="admin-order-detail-main">
      <section className="admin-orders-panel admin-order-detail-card" aria-labelledby="admin-order-items-title"><div className="admin-order-card-heading"><h2 id="admin-order-items-title">Order items</h2><span>{order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}</span></div>
        <ul className="admin-order-items">{order.items.map((item) => <li key={item.id}><span className="admin-order-product-icon"><Icon name="products" /></span><div><h3>{item.name}</h3><p>SKU {item.sku}</p>{item.options?.description && <p>{item.options.description}</p>}<p>Qty {item.quantity} · {formatCurrency(item.unitPriceMinor)} each</p>{item.cancelledQuantity > 0 && <p>Cancelled quantity: {item.cancelledQuantity}</p>}</div><strong>{formatCurrency(item.unitPriceMinor * item.quantity)}</strong></li>)}</ul>
        <dl className="admin-order-totals"><div><dt>Subtotal</dt><dd>{formatCurrency(order.subtotalMinor)}</dd></div><div><dt>Delivery</dt><dd>{formatCurrency(order.deliveryMinor)}</dd></div><div><dt>Order total</dt><dd>{formatCurrency(order.totalMinor)}</dd></div></dl>
      </section>
      <section className="admin-orders-panel admin-order-detail-card" aria-labelledby="admin-order-payments-title"><div className="admin-order-card-heading"><h2 id="admin-order-payments-title">Payment details</h2><OrderStatusBadge status={order.paymentStatus} payment /></div>
        <p className="admin-order-note">Saved payment records only. No provider status checks or payment actions are performed here.</p>
        {order.payments.length ? <ol className="admin-order-payments">{order.payments.map((payment) => <li key={payment.id}><div><OrderStatusBadge status={payment.status} payment /><time dateTime={payment.createdAt}>{orderDate(payment.createdAt)}</time></div><strong>{formatCurrency(payment.amountMinor)}</strong></li>)}</ol> : <p className="muted">No payment attempts recorded.</p>}
        {order.reversals.length > 0 && <><h3>Cancellation payment history</h3><ul className="admin-order-reversals">{order.reversals.map((reversal) => <li key={reversal.id}><div><strong>{reversal.action === 'refund' ? 'Refund' : reversal.action === 'void' ? 'Void' : 'Reversal'} · {reversal.status}</strong><p><time dateTime={reversal.createdAt}>{orderDate(reversal.createdAt)}</time> · {formatCurrency(reversal.amountMinor)}</p></div></li>)}</ul><p className="admin-order-note">A submitted refund still requires bank processing; it does not confirm funds have reached the customer.</p></>}
      </section>
    </div><div className="admin-order-detail-side">
      <section className="admin-orders-panel admin-order-detail-card" aria-labelledby="admin-order-customer-title"><h2 id="admin-order-customer-title">Customer</h2><div className="admin-order-customer"><span className="admin-order-avatar" aria-hidden="true">{customerName(order.customer).slice(0, 1).toUpperCase()}</span><div><strong>{customerName(order.customer)}</strong><small>{order.customer.email}</small></div></div></section>
      <section className="admin-orders-panel admin-order-detail-card" aria-labelledby="admin-order-shipping-title"><h2 id="admin-order-shipping-title">Shipping address</h2>{address ? <address><strong>{address.recipientName}</strong><span>{address.addressLine1}</span>{address.addressLine2 && <span>{address.addressLine2}</span>}<span>{[address.postalCode, address.city].filter(Boolean).join(' ')}</span>{address.countryCode && <span>{address.countryCode === 'SE' ? 'Sweden' : address.countryCode}</span>}{address.phoneNumber && <span>{address.phoneNumber}</span>}</address> : <p className="muted">No shipping address recorded.</p>}</section>
      <AdminOrderShipment order={order} />
    </div></div>
  </main>;
}
