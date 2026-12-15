import { orderReference } from '../../../utils/orderReference';
import { Link, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/Button';
import { formatCurrency } from '../../../utils/formatCurrency';
import { CheckoutPayment } from './CheckoutPayment';
import { CheckoutHeader } from './CheckoutHeader';
import { OrderItems } from './OrderItems';
import { Icon } from '../../../components/ui/Icon';
import '../styles/order-overview.css';

export function CheckoutOrder({ flow, userId, selection, onChange, onSubmit }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const order = flow.data?.order;
  const status = flow.data?.payment?.status;
  const paid = status === 'succeeded';
  const review = status === 'refund_required';
  const closed = order && (order.status !== 'pending_payment' || Date.parse(order.expiresAt) <= now);
  const canPay = order && !closed && !paid && !review && !flow.uncertain && !['processing', 'unknown'].includes(status);
  if (paid && order) return <Navigate to={`/checkout/success/${order.id}`} replace />;
  return <div className="checkout-shell"><CheckoutHeader title="Payment" />
    <main id="content" className="order-overview order-payment-overview" tabIndex={-1}>
    <div className="order-overview-grid">
    <section className="checkout-panel order-payment-card">
      <span className="order-payment-symbol"><Icon name={review || closed ? 'info' : 'lock'} /></span>
      <span className="order-eyebrow">ONE LAST STEP</span>
      <h2>{review ? 'Your payment needs review' : closed ? 'Your reservation has ended' : status === 'declined' ? 'Let’s try another payment method' : 'Let’s finish your order'}</h2>
      {review && <p role="alert">Payment was accepted after the order could no longer be paid. It has been flagged for refund review. Do not pay again.</p>}
      {!paid && !review && (flow.uncertain || ['processing', 'unknown'].includes(status)) && <p role="status">Payment is awaiting confirmation. Check status before trying another payment.</p>}
      {status === 'declined' && <p role="alert">Payment was not accepted. Choose a saved card or enter new card details to try again on this order.</p>}
      {closed && !paid && !review && <p role="status">This order is closed or its reservation has expired. Any unconfirmed payment still needs its status checked.</p>}
      {flow.isPending && !order && <p role="status">Loading your order…</p>}
      {(flow.message || flow.isError) && <p role="alert">{flow.message || 'Could not load the order. Check its status before continuing.'}</p>}
      {canPay && <><CheckoutPayment userId={userId} selection={selection} onChange={onChange} disabled={flow.busy} />
        <Button className="order-pay-button" variant="primary" disabled={flow.busy || !selection} loading={flow.busy} onClick={onSubmit}>Pay for this order</Button></>}
      <div className="order-recovery-actions">
      {!paid && !review && <Button disabled={flow.busy} loading={flow.busy} onClick={() => { void flow.check().catch(() => {}); }}>{flow.hasOrder ? 'Check payment status' : 'Recover order'}</Button>}
      {closed && !flow.uncertain && !['processing', 'unknown'].includes(status) && <Button onClick={flow.reset}>Start a new checkout</Button>}
      </div><Link className="order-back-link" to="/products">Continue shopping</Link>
    </section>
    {order && <aside className="checkout-panel order-total-card" aria-labelledby="pending-order-title">
      <div className="order-card-heading"><span><Icon name="bag" /><h2 id="pending-order-title">Order overview</h2></span></div>
      <span className="order-reference-short">{orderReference(order.id)}</span>
      <OrderItems items={order.items} />
      <dl><div className="order-grand-total"><dt>Order total</dt><dd>{formatCurrency(order.totalMinor)}</dd></div></dl>
      <p className="checkout-muted">Your items are reserved while this order is pending and unexpired.</p>
    </aside>}
    </div>
  </main></div>;
}
