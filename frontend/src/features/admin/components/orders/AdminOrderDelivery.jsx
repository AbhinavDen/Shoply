import { useRef, useState } from 'react';
import { Button } from '../../../../components/ui/Button';
import { Modal } from '../../../../components/ui/Modal';
import { useDeliverOrder } from '../../hooks/useDeliverOrder';
import { orderDate, orderReference } from '../../utils/adminOrders';

export function AdminOrderDelivery({ order }) {
  const delivery = useDeliverOrder();
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  const eligible = order.status === 'shipped' && Boolean(order.shipment);
  function close() { if (!submitting.current) setConfirming(false); }
  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await delivery.mutateAsync({ orderId: order.id });
      setConfirming(false);
    } catch {
      // Keep errors visible and allow a safe retry after an uncertain response.
    } finally { submitting.current = false; }
  }
  return <>
    {order.status === 'delivered' && <p className="admin-order-note" role="status">Delivery recorded manually.
      {order.shipment?.deliveredAt && <> Recorded <time dateTime={order.shipment.deliveredAt}>{orderDate(order.shipment.deliveredAt)}</time>.</>}
    </p>}
    {eligible && <Button variant="primary" onClick={() => { delivery.reset(); setConfirming(true); }}>Mark as delivered</Button>}
    <Modal open={confirming && eligible} onClose={close} dismissible={!delivery.isPending}
      label="Confirm delivery" describedBy="delivery-confirm-description" className="admin-shipment-dialog">
      <h2>Confirm delivery</h2>
      <p id="delivery-confirm-description">Mark order {orderReference(order.id)} as delivered? Confirm only after verifying delivery. This is a manual update and the customer will see the delivered status.</p>
      {delivery.error && <p role="alert">{delivery.error.message}</p>}
      <div className="admin-shipment-dialog-actions"><Button disabled={delivery.isPending} onClick={close}>Go back</Button>
        <Button variant="primary" loading={delivery.isPending} onClick={confirm}>{delivery.isPending ? 'Saving delivery…' : 'Confirm delivery'}</Button></div>
    </Modal>
  </>;
}
