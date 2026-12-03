import { useRef, useState } from 'react';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { Modal } from '../../../../components/ui/Modal';
import { useShipOrder } from '../../hooks/useShipOrder';
import { orderDate, orderReference } from '../../utils/adminOrders';
import { ShipmentCorrection } from './ShipmentCorrection';
import { AdminOrderDelivery } from './AdminOrderDelivery';

export function AdminOrderShipment({ order }) {
  const ship = useShipOrder();
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [review, setReview] = useState(null);
  const [validationError, setValidationError] = useState('');
  const submitting = useRef(false);
  const eligible = ['paid', 'confirmed'].includes(order.status) && order.paymentStatus === 'succeeded'
    && !order.reversals.some((item) => item.status !== 'failed');

  function reviewShipment(event) {
    event.preventDefault();
    const draft = { carrier: carrier.trim(), trackingNumber: trackingNumber.trim() };
    if (!draft.carrier || draft.carrier.length > 100 || /[\p{Cc}\p{Cf}]/u.test(draft.carrier)
      || !draft.trackingNumber || draft.trackingNumber.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(draft.trackingNumber)) {
      setValidationError('Enter a carrier and a tracking number using letters, numbers, spaces, dots, underscores, slashes or hyphens.');
      return;
    }
    setValidationError('');
    ship.reset();
    setReview(draft);
  }
  async function confirmShipment() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await ship.mutateAsync({ orderId: order.id, shipment: review });
      setReview(null);
    } catch {
      // Keep the server error visible and allow an identical, safe retry.
    } finally { submitting.current = false; }
  }
  function close() { if (!submitting.current) setReview(null); }

  return <section className="admin-orders-panel admin-order-detail-card" aria-labelledby="admin-shipment-title">
    <div className="admin-order-card-heading"><h2 id="admin-shipment-title">Shipment</h2><Icon name="truck" /></div>
    {order.shipment ? <>
      <p className="admin-order-shipment-saved" role="status"><Icon name="check" />Shipment recorded</p>
      <dl className="admin-order-shipment-details"><div><dt>Carrier</dt><dd>{order.shipment.carrier}</dd></div><div><dt>Tracking number</dt><dd>{order.shipment.trackingNumber}</dd></div><div><dt>Shipped</dt><dd><time dateTime={order.shipment.shippedAt}>{orderDate(order.shipment.shippedAt)}</time></dd></div></dl>
      <p className="admin-order-note">These saved details are visible to the customer.</p>
      <ShipmentCorrection order={order} />
      <AdminOrderDelivery order={order} />
    </> : eligible ? <form className="admin-shipment-form" onSubmit={reviewShipment}>
      <p className="admin-order-note">Enter the shipment details after handing this order to the carrier.</p>
      <label htmlFor="shipment-carrier">Carrier</label><input className="ui-input" id="shipment-carrier" value={carrier} onChange={(event) => setCarrier(event.target.value)} required maxLength={100} placeholder="e.g. PostNord" />
      <label htmlFor="shipment-number">Tracking number</label><input className="ui-input" id="shipment-number" value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} required maxLength={120} autoCapitalize="off" spellCheck={false} />
      {validationError && <p role="alert">{validationError}</p>}
      <Button type="submit" variant="primary"><Icon name="truck" />Mark as shipped</Button>
    </form> : <p className="admin-order-note">Shipping is available for paid or confirmed orders with a successful payment and no pending cancellation or reversal. This order is not eligible.</p>}
    <Modal open={Boolean(review) && !order.shipment} onClose={close} dismissible={!ship.isPending} className="admin-shipment-dialog" label="Confirm shipment" describedBy="shipment-confirm-description">
      <h2>Confirm shipment</h2>
      <p id="shipment-confirm-description">Mark order {orderReference(order.id)} as shipped? The customer will see these details. Later corrections require a reason and are recorded in the history.</p>
      <dl className="admin-order-shipment-details"><div><dt>Carrier</dt><dd>{review?.carrier}</dd></div><div><dt>Tracking number</dt><dd>{review?.trackingNumber}</dd></div></dl>
      {ship.error && <p role="alert">{ship.error.message}</p>}
      <div className="admin-shipment-dialog-actions"><Button disabled={ship.isPending} onClick={close}>Go back</Button><Button variant="primary" disabled={!eligible} loading={ship.isPending} onClick={confirmShipment}>{ship.isPending ? 'Saving shipment…' : 'Confirm shipment'}</Button></div>
    </Modal>
  </section>;
}
