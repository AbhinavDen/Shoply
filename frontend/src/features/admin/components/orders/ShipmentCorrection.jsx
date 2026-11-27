import { useRef, useState } from 'react';
import { Button } from '../../../../components/ui/Button';
import { Modal } from '../../../../components/ui/Modal';
import { useCorrectShipment } from '../../hooks/useCorrectShipment';

export function ShipmentCorrection({ order }) {
  const correction = useCorrectShipment();
  const [draft, setDraft] = useState(null);
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const eligible = order.shipment && ['shipped', 'delivered'].includes(order.status);

  function open() {
    correction.reset(); setReview(null); setError(''); setNotice('');
    setDraft({ carrier: order.shipment.carrier, trackingNumber: order.shipment.trackingNumber,
      reason: '', expectedVersion: order.shipment.version,
      previousCarrier: order.shipment.carrier, previousTrackingNumber: order.shipment.trackingNumber });
  }
  function close() { if (!submitting.current) { setDraft(null); setReview(null); } }
  function change(key, value) { setDraft((previous) => ({ ...previous, [key]: value })); }
  function prepare(event) {
    event.preventDefault();
    const input = { carrier: draft.carrier.trim(), trackingNumber: draft.trackingNumber.trim(), reason: draft.reason.trim(), expectedVersion: draft.expectedVersion };
    if (!input.carrier || input.carrier.length > 100 || /[\p{Cc}\p{Cf}]/u.test(input.carrier)
      || !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(input.trackingNumber) || input.trackingNumber.length > 120 || !input.reason || input.reason.length > 500) {
      setError('Enter valid carrier and tracking details and a reason of up to 500 characters.'); return;
    }
    if (input.carrier === draft.previousCarrier && input.trackingNumber === draft.previousTrackingNumber) {
      setError('Change the carrier or tracking number before saving a correction.'); return;
    }
    setError(''); correction.reset(); setReview({ input, requestId: crypto.randomUUID() });
  }
  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await correction.mutateAsync({ orderId: order.id, ...review });
      setDraft(null); setReview(null); setNotice('Shipment details updated.');
    } catch { /* Keep the same retry key when the response is uncertain. */ }
    finally { submitting.current = false; }
  }
  async function reload() {
    await correction.refresh(); close();
    setNotice('Latest shipment details loaded. Open Edit shipment to review a new correction.');
  }
  return <>
    {eligible && <Button onClick={open}>Edit shipment</Button>}
    <p className="admin-order-note" role="status">{notice}</p>
    <Modal open={Boolean(draft)} onClose={close} dismissible={!correction.isPending} className="admin-shipment-dialog" label={review ? 'Confirm shipment correction' : 'Edit shipment'}>
      {draft && (review ? <>
        <h2>Confirm shipment correction</h2><p>The customer will see these details. The original shipment date and order status will stay the same.</p>
        <dl className="admin-order-shipment-details"><div><dt>Carrier</dt><dd>{draft.previousCarrier} → <strong>{review.input.carrier}</strong></dd></div><div><dt>Tracking number</dt><dd>{draft.previousTrackingNumber} → <strong>{review.input.trackingNumber}</strong></dd></div><div><dt>Reason</dt><dd>{review.input.reason}</dd></div></dl>
        {correction.error && <div role="alert"><p>{correction.error.message}</p>{correction.error.status === 409 && <Button onClick={reload}>Reload latest details</Button>}</div>}
        <div className="admin-shipment-dialog-actions"><Button disabled={correction.isPending} onClick={() => setReview(null)}>Go back</Button><Button variant="primary" loading={correction.isPending} disabled={correction.error?.status === 409} onClick={confirm}>{correction.isPending ? 'Saving correction…' : 'Confirm correction'}</Button></div>
      </> : <form className="admin-shipment-form" onSubmit={prepare}>
        <h2>Edit shipment</h2><label htmlFor="correction-carrier">Carrier</label><input className="ui-input" id="correction-carrier" required maxLength={100} value={draft.carrier} onChange={(event) => change('carrier', event.target.value)} />
        <label htmlFor="correction-number">Tracking number</label><input className="ui-input" id="correction-number" required maxLength={120} value={draft.trackingNumber} onChange={(event) => change('trackingNumber', event.target.value)} />
        <label htmlFor="correction-reason">Reason for correction</label><textarea id="correction-reason" required maxLength={500} rows={3} value={draft.reason} onChange={(event) => change('reason', event.target.value)} />
        {error && <p role="alert">{error}</p>}<Button type="submit" variant="primary">Review correction</Button>
      </form>)}
    </Modal>
    {(order.shipmentCorrections?.length > 0) && <details className="admin-shipment-history"><summary>Correction history · latest {order.shipmentCorrections.length}</summary><ol>{order.shipmentCorrections.map((item) => <li key={item.id}>
      <strong>Version {item.version}</strong><p>{item.adminName} · <time dateTime={item.createdAt}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))}</time></p>
      <dl><div><dt>Carrier</dt><dd>{item.previousCarrier} → {item.carrier}</dd></div><div><dt>Tracking number</dt><dd>{item.previousTrackingNumber} → {item.trackingNumber}</dd></div></dl><p className="admin-correction-reason">{item.reason}</p>
    </li>)}</ol></details>}
  </>;
}
