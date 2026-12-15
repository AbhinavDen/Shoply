import { orderReference } from '../../../utils/orderReference';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { Icon } from '../../../components/ui/Icon';
import { Button } from '../../../components/ui/Button';
import { formatCurrency } from '../../../utils/formatCurrency';
import { fetchOrderPayment } from '../api/orderPayment.api';
import { CheckoutHeader } from './CheckoutHeader';
import { OrderItems } from './OrderItems';
import '../styles/checkout.css';
import '../styles/order-overview.css';

export function OrderSuccess() {
  const { orderId } = useParams();
  const { data: user } = useAuth();
  const query = useQuery({
    queryKey: ['order-payment', user.id, orderId],
    queryFn: ({ signal }) => fetchOrderPayment(orderId, signal), retry: false,
  });
  const { order, payment } = query.data || {};
  const confirmed = payment?.status === 'succeeded'
    && ['paid', 'confirmed', 'shipped', 'delivered'].includes(order?.status);
  useEffect(() => {
    if (!confirmed) return;
    const key = `shoply-checkout:${user.id}`;
    try {
      if (JSON.parse(sessionStorage.getItem(key))?.orderId === orderId) sessionStorage.removeItem(key);
    } catch { /* Confirmation remains available from its URL. */ }
  }, [confirmed, user.id, orderId]);

  const address = order?.deliveryAddress;
  const itemCount = order?.items.reduce((sum, item) => sum + item.quantity, 0);
  return <div className="checkout-shell order-success-shell">
    <CheckoutHeader title="Order confirmation" />
    <main id="content" className="order-overview" tabIndex={-1}>
      {query.isPending ? <section className="checkout-panel order-page-message" role="status"><Icon name="lock" /><h2>Getting your order details…</h2><p>We’re checking your payment confirmation.</p></section>
        : query.isError ? <section className="checkout-panel order-page-message" role="alert"><Icon name="info" /><h2>We couldn’t load this order</h2><p>{query.error.status === 404 ? 'This order could not be found in your account.' : 'Your order details are temporarily unavailable. Please try again.'}</p><Button loading={query.isFetching} onClick={() => query.refetch()}>Try again</Button><Link to="/products">Back to shopping</Link></section>
          : !confirmed ? <section className="checkout-panel order-page-message"><Icon name="info" /><h2>This payment isn’t confirmed yet</h2><p>Return to checkout to check its status. You won’t need to create another order.</p><Link className="button primary" to="/checkout">Return to checkout</Link></section>
            : <>
              <section className="order-success-intro" aria-labelledby="order-success-title">
                <span className="order-success-check"><Icon name="check" /></span>
                <span className="order-eyebrow">ALL SET, {user.firstName || 'SHOPPER'}</span>
                <h2 id="order-success-title">Thank you for your order!</h2>
                <p>Your payment is confirmed. Here’s everything you ordered, all in one place.</p>
                <div className="order-success-meta"><span>Order <strong>{orderReference(order.id)}</strong></span>
                  {order.createdAt && <span>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(order.createdAt))}</span>}
                  <span className="order-paid-badge"><Icon name="check" />Paid</span>
                </div>
              </section>
              <div className="order-overview-grid">
                <div className="order-overview-main">
                  <section className="checkout-panel" aria-labelledby="order-items-title">
                    <div className="order-card-heading"><span><Icon name="bag" /><h2 id="order-items-title">Your order</h2></span><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}</span></div>
                    <OrderItems items={order.items} />
                  </section>
                  <section className="checkout-panel order-delivery-card" aria-labelledby="order-delivery-title">
                    <div className="order-card-heading"><span><Icon name="truck" /><h2 id="order-delivery-title">Delivery details</h2></span></div>
                    <div className="order-delivery-grid"><div><h3>Shipping address</h3>
                      {address && <address><strong>{address.recipientName}</strong><span>{address.addressLine1}</span>{address.addressLine2 && <span>{address.addressLine2}</span>}<span>{address.postalCode} {address.city}</span><span>{address.countryCode === 'SE' ? 'Sweden' : address.countryCode}</span>{address.phoneNumber && <span>{address.phoneNumber}</span>}</address>}
                    </div><div className="order-delivery-note"><span className="order-small-icon"><Icon name="products" /></span><h3>What happens next?</h3><p>Your order is recorded. Dispatch and delivery details will appear when they become available.</p></div></div>
                  </section>
                </div>
                <aside className="checkout-panel order-total-card" aria-labelledby="order-total-title">
                  <h2 id="order-total-title">Order summary</h2><p>All amounts in Swedish kronor</p>
                  <dl><div><dt>Items subtotal</dt><dd>{formatCurrency(order.subtotalMinor)}</dd></div><div><dt>Delivery</dt><dd>{order.deliveryMinor === 0 ? <><span className="order-free">Free</span><span className="sr-only"> — {formatCurrency(0)}</span></> : formatCurrency(order.deliveryMinor)}</dd></div><div className="order-grand-total"><dt>Total paid</dt><dd>{formatCurrency(order.totalMinor)}</dd></div></dl>
                  <div className="order-payment-detail"><Icon name="card" /><div><strong>Card payment</strong><span>Payment confirmed</span></div><Icon name="check" /></div>
                  <Link className="button primary order-shop-button" to="/products">Continue shopping <Icon name="bag" /></Link>
                  <details className="order-full-reference"><summary>Full order reference</summary><code>{order.id}</code></details>
                </aside>
              </div>
              <p className="order-sandbox-note"><Icon name="shield" />Sandbox order · Test payment only</p>
            </>}
    </main>
    <footer className="order-page-footer"><Link to="/">shoply.</Link><span>A little more joy in your everyday.</span></footer>
  </div>;
}
