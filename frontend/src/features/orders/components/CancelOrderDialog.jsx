import { orderReference } from '../../../utils/orderReference';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useCancelOrder } from '../hooks/useCancelOrder';

export function CancelOrderDialog({ order }) {
  const [open, setOpen] = useState(false);
  const submitting = useRef(false);
  const cancel = useCancelOrder();
  const navigate = useNavigate();
  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await cancel.mutateAsync(order.id);
      navigate(`/account/orders/${order.id}/cancelled`);
    } catch {
      // The mutation error is displayed inside the dialog, with retry available.
    } finally {
      submitting.current = false;
    }
  }
  function close() { if (!submitting.current) setOpen(false); }
  const eligible = ['pending_payment', 'paid', 'confirmed'].includes(order.status);
  return <>
    <Button disabled={!eligible}
      title={eligible ? undefined : 'Only orders that have not shipped can be cancelled'}
      onClick={() => { cancel.reset(); setOpen(true); }}>Cancel order</Button>
    <Modal open={open} onClose={close} dismissible={!cancel.isPending}
      className="cancel-order-dialog" label="Cancel this order?">
      <h2>Cancel this order?</h2>
      <p>This will cancel the entire order {orderReference(order.id)}. This cannot be undone.</p>
      {['paid', 'confirmed'].includes(order.status) && <p>We will request a payment void or full refund before confirming cancellation. A refund may take additional time to reach your account.</p>}
      {cancel.error && <p role="alert">{cancel.error.message}</p>}
      <div className="cancel-order-dialog-actions">
        <Button onClick={close} disabled={cancel.isPending}>Keep order</Button>
        <Button variant="primary" loading={cancel.isPending} onClick={confirm}>
          {cancel.isPending ? 'Cancelling…' : 'Yes, cancel order'}
        </Button>
      </div>
    </Modal>
  </>;
}
