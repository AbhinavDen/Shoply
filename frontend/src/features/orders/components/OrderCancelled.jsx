import { orderReference } from '../../../utils/orderReference';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { ProductImage } from '../../../components/ui/ProductImage';
import { fetchOrder } from '../api/orders.api';
import { useCancelOrder } from '../hooks/useCancelOrder';
import { formatCurrency } from '../../../utils/formatCurrency';
import '../styles/orders.css';

export function OrderCancelled() {
  const { orderId } = useParams();
  const { data: user } = useAuth();
  const cancel = useCancelOrder();
  const query = useQuery({
    queryKey: ['orders', user?.id, 'detail', orderId],
    queryFn: ({ signal }) => fetchOrder(orderId, signal),
    enabled: Boolean(user), retry: false,
  });
  if (query.isPending) return <p role="status">Checking your order…</p>;
  if (query.isError) return <section className="orders-message">
    <h1>We couldn’t load this order</h1><p role="alert">{query.error.message}</p>
    <Button onClick={() => query.refetch()}>Retry order</Button>
    <Link to="/account/orders">Your orders</Link>
  </section>;
  const { order, cancellation } = query.data;
  const active = cancellation && cancellation.status !== 'completed';
  async function checkCancellation() {
    try { await cancel.mutateAsync(orderId); } catch { /* Show the sanitized API error below. */ }
    await query.refetch();
  }
  return <section className="order-cancelled-page">
    <header className="order-cancelled-heading">
    <span className="order-cancelled-icon"><Icon name={order.status === 'cancelled' ? 'check' : 'info'} /></span>
    <h1>{order.status === 'cancelled' ? 'Your order has been cancelled' : active ? 'Cancellation awaiting confirmation' : 'This order has not been cancelled'}</h1>
    <p className="order-cancelled-reference">Order {orderReference(order.id)}</p>
    <p>{order.status === 'cancelled'
      ? 'The cancellation is confirmed. You can view your orders or continue shopping.'
      : 'Check your orders for its current status and available actions.'}</p>
    </header>
    <section className="order-cancelled-summary" aria-labelledby="cancelled-order-summary">
      <h2 id="cancelled-order-summary">Order summary</h2>
      <ul className="order-history-items">{order.items.map((item) => <li key={item.id}>
        <div className="order-history-image"><ProductImage image={item.image} name={item.name} /></div>
        <div><h3>{item.name}</h3>{item.options?.description && <p>{item.options.description}</p>}
          <p>Qty {item.quantity} <span aria-hidden="true">·</span> {formatCurrency(item.unitPriceMinor)} each</p></div>
      </li>)}</ul>
      <dl className="order-cancelled-total"><dt>Order total</dt><dd>{formatCurrency(order.totalMinor)}</dd></dl>
    </section>
    {cancellation?.status === 'completed' && <section className="order-cancelled-refund" aria-labelledby="cancellation-payment-heading">
      <Icon name="info" />
      <div>{cancellation.action === 'void' ? <>
        <h2 id="cancellation-payment-heading">Payment voided</h2>
        <p>Your payment was voided. Your bank may take time to release the authorization.</p>
      </> : <>
        <h2 id="cancellation-payment-heading">Refund submitted</h2>
        <strong className="order-cancelled-amount">{formatCurrency(cancellation.amountMinor)}</strong>
        <p>Bank processing is still required; this does not confirm the money has reached your account.</p>
      </>}</div>
    </section>}
    {cancellation?.status === 'completed' && cancellation.action === 'refund' && <section className="order-cancelled-next" aria-labelledby="cancellation-next-heading">
      <h2 id="cancellation-next-heading">What happens next</h2>
      <ol>
        <li className="order-cancelled-step-complete"><span className="order-cancelled-step-icon"><Icon name="check" /></span><div>Refund submitted<span>Completed</span></div></li>
        <li><span className="order-cancelled-step-icon" aria-hidden="true">2</span><div>Bank processing<span>Pending · May take a few business days</span></div></li>
        <li><span className="order-cancelled-step-icon" aria-hidden="true">3</span><div>Funds arrive in your account<span>Pending</span></div></li>
      </ol>
    </section>}
    {active && <>
      <p>{cancellation.status === 'failed' ? 'The provider declined the reversal. Your order remains active. You may retry cancellation.'
        : 'We have not confirmed cancellation yet. Check the existing request; do not submit a separate refund request.'}</p>
      <Button loading={cancel.isPending || query.isFetching} onClick={checkCancellation}>
        {cancellation.status === 'failed' ? 'Retry cancellation' : 'Check cancellation status'}
      </Button>
    </>}
    {cancel.error && <p role="alert">{cancel.error.message}</p>}
    <div className="order-cancelled-links"><Link className="button primary" to="/products">Continue shopping</Link><Link className="button" to="/account/orders">Your orders</Link></div>
  </section>;
}
