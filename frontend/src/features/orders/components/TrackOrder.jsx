import { orderReference } from '../../../utils/orderReference';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { ProductImage } from '../../../components/ui/ProductImage';
import { formatCurrency } from '../../../utils/formatCurrency';
import { useOrders } from '../hooks/useOrders';
import '../styles/orders.css';
import '../styles/track-order.css';

const dateFormatter = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' });
const statusLabels = {
  pending_payment: 'Awaiting payment', paid: 'Payment confirmed', confirmed: 'Order confirmed',
  shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired',
};
const previewSteps = [
  { label: 'Order placed', icon: 'check', state: 'complete', description: 'Completed' },
  { label: 'Processing', icon: 'products', state: 'current', description: 'Current preview step' },
  { label: 'Shipped', icon: 'truck', state: 'upcoming', description: 'Upcoming' },
  { label: 'Delivered', icon: 'pin', state: 'upcoming', description: 'Upcoming' },
];

function DeliveryPreview({ order }) {
  if (order.shipment) return <SavedDelivery order={order} />;
  return <div className="track-order-main">
    <section className="track-order-card" aria-labelledby="delivery-status-title">
      <span className="track-order-eyebrow">Delivery status preview</span>
      <h2 id="delivery-status-title" className="track-order-headline">Your order is being prepared</h2>
      <p className="track-order-muted">Estimated delivery: to be announced</p>
      <p className="track-order-preview-note">Static preview only. The steps below do not reflect live shipment or payment updates.</p>
      <ol className="track-order-stepper" aria-label="Delivery progress preview">
        {previewSteps.map((step) => <li key={step.label} className={`track-step-${step.state}`} aria-current={step.state === 'current' ? 'step' : undefined}>
          <span className="track-step-icon"><Icon name={step.icon} /></span>
          <div><strong>{step.label}</strong><span>{step.description}</span></div>
        </li>)}
      </ol>
    </section>
    <section className="track-order-card" aria-labelledby="shipment-timeline-title">
      <h2 id="shipment-timeline-title">Shipment timeline</h2>
      <p className="track-order-muted">Only the order placed date is recorded order information. Other entries are placeholders.</p>
      <ol className="track-order-timeline" aria-label="Shipment timeline preview">
        <li className="track-timeline-complete"><span className="track-timeline-icon"><Icon name="check" /></span><div><h3>Order placed</h3><time dateTime={order.createdAt}>{dateFormatter.format(new Date(order.createdAt))}</time></div></li>
        {['Payment confirmed', 'Preparing your items', 'Handed to carrier', 'Delivered'].map((label) => <li key={label}>
          <span className="track-timeline-icon" aria-hidden="true" /><div><h3>{label}</h3><span>Pending</span></div>
        </li>)}
      </ol>
      <p className="track-order-info"><Icon name="info" /><span>Detailed tracking updates will appear here once your order ships.</span></p>
    </section>
  </div>;
}

function SavedDelivery({ order }) {
  const delivered = order.status === 'delivered';
  const current = delivered ? 3 : 2;
  return <div className="track-order-main">
    <section className="track-order-card" aria-labelledby="delivery-status-title">
      <span className="track-order-eyebrow">Delivery status</span>
      <h2 id="delivery-status-title" className="track-order-headline">{delivered ? 'Your order is marked as delivered' : 'Your order has shipped'}</h2>
      <p className="track-order-muted">{delivered
        ? order.shipment.deliveredAt
          ? <>Delivery recorded on <time dateTime={order.shipment.deliveredAt}>{dateFormatter.format(new Date(order.shipment.deliveredAt))}</time></>
          : 'Delivery date not recorded.'
        : 'Estimated delivery: to be announced'}</p>
      <p className="track-order-preview-note">Shipment details recorded by our team. Live carrier updates are not available.</p>
      <ol className="track-order-stepper" aria-label="Delivery progress">
        {previewSteps.map((step, index) => {
          const complete = delivered || index < current;
          return <li key={step.label} className={`track-step-${complete ? 'complete' : index === current ? 'current' : 'upcoming'}`} aria-current={index === current ? 'step' : undefined}>
            <span className="track-step-icon"><Icon name={complete ? 'check' : step.icon} /></span><div><strong>{step.label}</strong><span>{complete ? 'Completed' : index === current ? 'Recorded status' : 'Upcoming'}</span></div>
          </li>;
        })}
      </ol>
    </section>
    <section className="track-order-card" aria-labelledby="shipment-timeline-title">
      <h2 id="shipment-timeline-title">Shipment timeline</h2>
      <ol className="track-order-timeline" aria-label="Saved shipment events">
        <li className="track-timeline-complete"><span className="track-timeline-icon"><Icon name="check" /></span><div><h3>Order placed</h3><time dateTime={order.createdAt}>{dateFormatter.format(new Date(order.createdAt))}</time></div></li>
        <li className="track-timeline-complete"><span className="track-timeline-icon"><Icon name="check" /></span><div><h3>Marked as shipped</h3><time dateTime={order.shipment.shippedAt}>{dateFormatter.format(new Date(order.shipment.shippedAt))}</time></div></li>
        <li className={delivered ? 'track-timeline-complete' : undefined}>
          <span className="track-timeline-icon" aria-hidden="true">{delivered && <Icon name="check" />}</span>
          <div><h3>Delivered</h3>{delivered
            ? order.shipment.deliveredAt
              ? <time dateTime={order.shipment.deliveredAt}>{dateFormatter.format(new Date(order.shipment.deliveredAt))}</time>
              : <span>Delivery date not recorded.</span>
            : <span>Pending</span>}</div>
        </li>
      </ol>
      <p className="track-order-info"><Icon name="info" /><span>Your carrier and tracking number are shown in Tracking details. No live carrier updates are available here.</span></p>
    </section>
  </div>;
}

function TrackingDetails({ shipment }) {
  const [copyMessage, setCopyMessage] = useState('');
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(shipment.trackingNumber);
      setCopyMessage('Tracking number copied.');
    } catch {
      setCopyMessage('Copy is unavailable. Select the tracking number above to copy it manually.');
    }
  }
  return <section className="track-order-card" aria-labelledby="track-details-title">
    <h2 id="track-details-title">Tracking details</h2>
    <dl className="track-order-details"><div><dt>Carrier</dt><dd>{shipment?.carrier || 'Not available yet'}</dd></div><div><dt>Tracking number</dt><dd className="track-order-tracking-number">{shipment?.trackingNumber || 'Not available yet'}</dd></div></dl>
    <Button disabled={!shipment} onClick={shipment ? copyNumber : undefined} aria-describedby="tracking-copy-help">Copy tracking number</Button>
    <p id="tracking-copy-help" className="track-order-muted track-order-helper">{shipment ? 'Saved shipment details. Live carrier updates are not available.' : 'Available once shipped'}</p>
    <p className="track-order-muted track-order-helper" role="status">{copyMessage}</p>
  </section>;
}

function OrderDetails({ order }) {
  const address = order.deliveryAddress;
  return <div className="track-order-side">
    <section className="track-order-card" aria-labelledby="track-summary-title">
      <h2 id="track-summary-title">Order summary</h2>
      <ul className="order-history-items">{order.items.map((item) => <li key={item.id}>
        <div className="order-history-image"><ProductImage image={item.image} name={item.name} /></div>
        <div><h3>{item.name}</h3><p>Qty {item.quantity}</p><p>{formatCurrency(item.unitPriceMinor)} each</p></div>
      </li>)}</ul>
      <dl className="track-order-total"><dt>Order total</dt><dd>{formatCurrency(order.totalMinor)}</dd></dl>
    </section>
    <section className="track-order-card" aria-labelledby="track-shipping-title">
      <h2 id="track-shipping-title">Shipping details</h2>
      <h3 className="track-order-label">Ship to</h3>
      {address ? <address>
        {address.recipientName && <strong>{address.recipientName}</strong>}
        {address.addressLine1 && <span>{address.addressLine1}</span>}
        {address.addressLine2 && <span>{address.addressLine2}</span>}
        {(address.postalCode || address.city) && <span>{[address.postalCode, address.city].filter(Boolean).join(' ')}</span>}
        {address.countryCode && <span>{address.countryCode === 'SE' ? 'Sweden' : address.countryCode}</span>}
      </address> : <p className="track-order-muted">Shipping details not available</p>}
      <dl className="track-order-details"><div><dt>Delivery method</dt><dd>Not recorded</dd></div></dl>
    </section>
    <TrackingDetails shipment={order.shipment} />
  </div>;
}

export function TrackOrder() {
  const { orderId } = useParams();
  const { data: user } = useAuth();
  // Reuse the order history query and its existing ID search, including on direct visits.
  const query = useOrders(user?.id, { q: orderId, period: 'all', tab: 'all', page: '1' });
  if (query.isPending) return <p role="status">Loading your order…</p>;
  if (query.isError) return <section className="orders-message">
    <h1>We couldn’t load this order</h1><p role="alert">{query.error.message}</p>
    <Button onClick={() => query.refetch()}>Retry order</Button><Link to="/account/orders">Back to orders</Link>
  </section>;
  const order = query.data.orders.find((item) => item.id === orderId);
  if (!order) return <section className="orders-message">
    <Icon name="bag" /><h1>Order not found</h1><p>This order is not available in your account.</p><Link className="button" to="/account/orders">Back to orders</Link>
  </section>;
  if (order.status === 'cancelled') return <section className="orders-message">
    <Icon name="info" /><h1>Track order</h1><p>This order was cancelled, so there is nothing to track</p>
    <Link className="button" to={`/account/orders/${order.id}/cancelled`}>View cancellation details</Link><Link className="button" to="/account/orders">Back to orders</Link>
  </section>;
  return <div className="track-order-page">
    <header className="track-order-heading">
      <Link className="back-link track-order-back" to="/account/orders"><Icon name="back" />Back to orders</Link>
      <h1>Track order</h1>
      <div className="track-order-meta"><span className="track-order-reference">{orderReference(order.id)}</span>
        <span>Order placed <time dateTime={order.createdAt}>{dateFormatter.format(new Date(order.createdAt))}</time></span>
        <span className="order-status-badge track-order-status">{statusLabels[order.status] || 'Order recorded'}</span>
      </div>
    </header>
    <div className="track-order-columns"><DeliveryPreview order={order} /><OrderDetails order={order} /></div>
    <footer className="track-order-actions"><Link className="button" to="/account/orders">Back to orders</Link><Link className="button primary" to="/products">Continue shopping</Link></footer>
  </div>;
}
