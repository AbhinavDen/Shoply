import { Icon } from '../../../components/ui/Icon';

// Match the existing customer order badge, with a tone for each saved status.
export function OrderStatus({ status, label, id }) {
  const icon = status === 'cancelled' || status === 'expired' ? 'close'
    : status === 'shipped' ? 'truck' : status === 'pending_payment' ? 'info' : 'check';
  return <h2 id={id} className={`order-status-badge order-status-${status}`}><Icon name={icon} />{label}</h2>;
}
