import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth';
import { useCart } from '../../cart';
import { AddressBook, useAddresses } from '../../addresses';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { Modal } from '../../../components/ui/Modal';
import { ProductImage } from '../../../components/ui/ProductImage';
import { formatCurrency } from '../../../utils/formatCurrency';
import { CheckoutPayment } from './CheckoutPayment';
import { CheckoutAvailability } from './CheckoutAvailability';
import { useCheckoutAvailability } from '../hooks/useCheckoutAvailability';
import { useOrderPayment } from '../hooks/useOrderPayment';
import { CheckoutOrder } from './CheckoutOrder';
import '../styles/checkout.css';

export function Checkout() {
  const { data: user } = useAuth();
  return <CheckoutContent key={user.id} user={user} />;
}

function CheckoutContent({ user }) {
  const cart = useCart();
  const addresses = useAddresses(user.id);
  const [choosingAddress, setChoosingAddress] = useState(false);
  const [payment, setPayment] = useState(null);
  const flow = useOrderPayment(user.id);
  const data = addresses.data;
  const address = data?.items.find((item) => item.id === (data.selectedAddressId || data.defaultAddressId));
  const items = cart.data?.items || [];
  const preview = useCheckoutAvailability(user.id, address?.id, cart);
  const totals = preview.isSuccess && !preview.isFetching && !cart.isFetching ? preview.data : null;
  const unavailableIds = new Set((preview.error?.details?.unavailableItems || []).map((item) => item.itemId));

  async function submit() {
    try {
      const result = await flow.submit({ addressId: address?.id, expectedTotalMinor: totals?.totalMinor }, payment);
      if (result?.payment?.status === 'declined') setPayment(null);
    } catch { /* The payment hook displays safe recovery guidance. */ }
    finally { if (payment?.paymentMethodNonce) setPayment(null); }
  }

  if (flow.hasOrder || flow.hasIntent) return <CheckoutOrder flow={flow} userId={user.id} selection={payment} onChange={setPayment} onSubmit={submit} />;

  return <div className="checkout-shell">
    <header className="checkout-header"><div className="checkout-header-inner">
      <Link className="checkout-brand" to="/" aria-label="Shoply home">shoply<span>.</span></Link>
      <h1><Icon name="lock" />Checkout</h1><Link className="checkout-back" to="/cart">Back to cart <Icon name="bag" /></Link>
    </div></header>
    <main id="content" tabIndex={-1} className="checkout-main">
      <div className="checkout-intro"><div><span className="checkout-eyebrow">ONE LAST LOOK</span><h2>Your everyday finds, almost yours.</h2><p>Review your details and everything in your bag.</p></div><span className="checkout-preview">Sandbox checkout</span></div>
      {cart.isPending ? <div className="checkout-loading" role="status">Loading your checkout…</div>
        : cart.isError ? <section className="checkout-panel" role="alert"><h2>We couldn’t load your cart.</h2><p>Please refresh it before continuing.</p><Button onClick={() => cart.refetch()} loading={cart.isFetching}>Retry cart</Button></section>
          : items.length === 0 ? <section className="checkout-panel checkout-empty"><Icon name="bag" /><h2>Your cart is empty</h2><p>Find something you love before checking out.</p><Link className="button primary" to="/products">Explore products</Link></section>
            : <div className="checkout-grid"><div className="checkout-sections">
              <section className="checkout-panel" aria-labelledby="checkout-address-title">
                <div className="checkout-section-heading"><span className="checkout-step">1</span><h2 id="checkout-address-title">Delivery address</h2>
                  {!addresses.isPending && !addresses.isError && <Button variant="text" onClick={() => setChoosingAddress(true)}>{address ? 'Change' : 'Add address'}</Button>}</div>
                {addresses.isPending ? <p role="status">Loading your address…</p> : addresses.isError ? <div role="alert"><p>We couldn’t load your addresses.</p><Button onClick={() => addresses.refetch()} loading={addresses.isFetching}>Retry addresses</Button></div>
                  : address ? <address className="checkout-address"><strong>Deliver to {address.recipientName}</strong><span>{address.addressLine1}</span>{address.addressLine2 && <span>{address.addressLine2}</span>}<span>{address.postalCode} {address.city}, Sweden</span><span className="checkout-muted">{address.phoneNumber}</span></address>
                    : <p className="checkout-muted">Choose or add a delivery address to get ready for checkout.</p>}
              </section>
              <CheckoutPayment userId={user.id} selection={payment} onChange={setPayment} disabled={flow.busy} />
              <div className="checkout-information"><Icon name="info" /><p><strong>Sandbox checkout.</strong><br />Confirming reserves your items, then submits your test payment.</p></div>
              <section className="checkout-panel" aria-labelledby="checkout-review-title">
                <div className="checkout-section-heading"><span className="checkout-step">3</span><h2 id="checkout-review-title">Review your items</h2><Link to="/cart">Edit cart</Link></div>
                <CheckoutAvailability preview={preview} hasUnavailableItems={items.some((item) => !item.available)} />
                <ul className="checkout-items" aria-label="Items to review">{items.map((item) => <li className={`checkout-item${!item.available || unavailableIds.has(item.id) ? ' checkout-item-unavailable' : ''}`} key={item.id}>
                  <Link to={`/products/${item.productId}`} className="checkout-item-image"><ProductImage image={item.image} name={item.name} /></Link>
                  <div><Link className="checkout-item-name" to={`/products/${item.productId}`}>{item.name}</Link>{item.options && <p>{item.options}</p>}<p>Qty: {item.quantity} <span aria-hidden="true">·</span> {formatCurrency(item.priceMinor)} each</p>{(!item.available || unavailableIds.has(item.id)) && <p className="checkout-stock-error">Unavailable in the requested quantity. Update this item in your cart.</p>}</div>
                  <strong>{formatCurrency(item.lineTotalMinor)}</strong>
                </li>)}</ul>
                <div className="checkout-delivery"><Icon name="truck" /><div><h3>Delivery</h3><p>Estimated arrival will appear here when available.</p></div></div>
              </section>
              <p className="checkout-bottom-note"><Icon name="shield" />Prices and availability will be checked again before you place an order.</p>
            </div>
              <aside className="checkout-summary checkout-panel" aria-labelledby="checkout-summary-title"><h2 id="checkout-summary-title">Order summary</h2><p className="checkout-muted">{cart.data.itemCount} {cart.data.itemCount === 1 ? 'item' : 'items'} in your bag</p>
                <dl><div><dt>Items subtotal</dt><dd>{totals ? formatCurrency(totals.subtotalMinor) : '—'}</dd></div><div><dt>Delivery</dt><dd>{totals ? formatCurrency(totals.deliveryMinor) : '—'}</dd></div><div className="checkout-subtotal"><dt>Total<small>Including delivery</small></dt><dd>{totals ? formatCurrency(totals.totalMinor) : '—'}</dd></div></dl>
                {!totals && <p className="checkout-muted" role="status">{!address ? 'Choose a delivery address to see your total.' : preview.isError ? 'Your total is unavailable until checkout is checked again.' : 'Calculating your total…'}</p>}
                <Button variant="primary" size="lg" disabled={flow.busy || !payment || (!totals && !flow.hasIntent)} loading={flow.busy} onClick={submit} aria-describedby="checkout-unavailable">Confirm order and pay <Icon name="lock" /></Button>
                <p id="checkout-unavailable" className="checkout-action-note">Sandbox only. Your chosen card is charged after stock is reserved.</p>
                {flow.message && <p role="alert">{flow.message}</p>}<Link className="checkout-summary-back" to="/cart">Return to cart</Link>
              </aside>
            </div>}
      <footer className="checkout-footer"><Link to="/">shoply.</Link><span>A little more joy in your everyday.</span></footer>
    </main>
    <Modal open={choosingAddress} onClose={() => setChoosingAddress(false)} label="Choose delivery address" className="checkout-address-modal"><h2>Choose delivery address</h2>
      {choosingAddress && <AddressBook user={user} chooser onSelected={() => setChoosingAddress(false)} />}
    </Modal>
  </div>;
}
