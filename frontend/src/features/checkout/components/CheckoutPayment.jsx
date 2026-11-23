import { useEffect, useState } from 'react';
import { AddCardForm, CardBrandIcon, usePaymentMethods } from '../../payments';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import '../../payments/styles/payments.css';

export function CheckoutPayment({ userId, selection, onChange, disabled = false }) {
  const query = usePaymentMethods(userId);
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [oneTime, setOneTime] = useState(false);
  const now = new Date();
  const expired = (card) => Number(card.expirationYear) < now.getFullYear()
    || (Number(card.expirationYear) === now.getFullYear() && Number(card.expirationMonth) < now.getMonth() + 1);
  const cards = query.data || [];
  const card = cards.find((item) => item.token === selection?.paymentMethodToken && !expired(item)) || cards.find((item) => !expired(item));
  const newCard = Boolean(selection?.paymentMethodNonce);
  useEffect(() => {
    if (!selection && card && onChange) onChange({ paymentMethodToken: card.token });
  }, [selection, card, onChange]);

  return <section className="checkout-panel" aria-labelledby="checkout-payment-title">
    <div className="checkout-section-heading"><span className="checkout-step">2</span><h2 id="checkout-payment-title">Payment method</h2>
      {card && <Button variant="text" disabled={disabled} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Done' : 'Change'}</Button>}</div>
    {newCard && <p role="status">New card ready for this payment. It will not be saved.</p>}
    {query.isPending && <p role="status">Loading saved cards…</p>}
    {query.isError ? <div role="alert"><p>We couldn’t load your saved cards.</p><Button onClick={() => query.refetch()} loading={query.isFetching}>Retry cards</Button></div>
      : card && !expanded && !newCard ? <div className="checkout-card-details"><CardBrandIcon brand={card.brand} /><div><strong>{card.brand} ending in {card.last4}</strong><p>Expires {card.expirationMonth}/{card.expirationYear}</p></div></div>
        : !query.isPending && <fieldset className="checkout-choices"><legend className="sr-only">Choose a payment method</legend>
          {cards.length === 0 && <p>No saved cards yet. Add a test card to get ready.</p>}
          {cards.map((item) => <label className="checkout-choice" key={item.token}>
            <input type="radio" name="checkout-card" checked={!newCard && card?.token === item.token} disabled={disabled || expired(item)} onChange={() => onChange?.({ paymentMethodToken: item.token })} />
            <CardBrandIcon brand={item.brand} /><span><strong>{item.brand} ending in {item.last4}</strong><small>{expired(item) ? 'Expired' : 'Expires'} {item.expirationMonth}/{item.expirationYear}</small></span>
          </label>)}
        </fieldset>}
    <Button variant="text" disabled={disabled} onClick={() => { setOneTime(true); setAdding(true); }}>Use a new card without saving</Button>
    <Button variant="text" disabled={disabled} onClick={() => { setOneTime(false); setAdding(true); }}>+ Add a card</Button>
    <p className="checkout-muted">Sandbox · Test cards only.</p>
    <Modal open={adding} onClose={() => setAdding(false)} dismissible={!saving} className="payment-modal" label={oneTime ? 'Use a new card' : 'Add a card'} describedBy="payment-dialog-description">
      {adding && <AddCardForm userId={userId} onClose={() => setAdding(false)} onSavingChange={setSaving}
        onTokenized={oneTime ? (nonce) => { onChange?.({ paymentMethodNonce: nonce }); setAdding(false); setExpanded(false); } : undefined}
        onSaved={(saved) => { onChange?.({ paymentMethodToken: saved.token }); setAdding(false); setExpanded(false); }} />}
    </Modal>
  </section>;
}
