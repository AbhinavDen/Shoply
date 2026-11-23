import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

const sdk = vi.hoisted(() => ({ createClient: vi.fn(), createFields: vi.fn() }));
vi.mock('braintree-web/client', () => ({ default: { create: sdk.createClient } }));
vi.mock('braintree-web/hosted-fields', () => ({ default: { create: sdk.createFields } }));

const address = { id: 'address-1', recipientName: 'Alex Shopper', addressLine1: 'Testgatan 1', city: 'Stockholm', postalCode: '11122', phoneNumber: '+46701234567' };
const card = { token: 'card-1', brand: 'Visa', last4: '1234', expirationMonth: '12', expirationYear: '2099' };
let empty, failCart, failDetails, unavailable, signedIn, requests, previewStatus, previewTotals, previewGate;
let paymentStatus, payGate, paymentRequests, orderRequests, savedOrder;
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  sessionStorage.clear();
  paymentStatus = 'succeeded'; payGate = null; paymentRequests = []; orderRequests = [];
  savedOrder = { id: '11111111-1111-4111-8111-111111111111', status: 'pending_payment', totalMinor: 27995,
    currency: 'SEK', subtotalMinor: 27995, deliveryMinor: 0, createdAt: '2026-11-23T12:00:00Z',
    deliveryAddress: { ...address, countryCode: 'SE' }, expiresAt: '2099-01-01T00:00:00Z',
    items: [{ id: 'snapshot-1', name: 'Everyday cup', quantity: 1, unitPriceMinor: 27995, options: { description: 'Color: White' },
      image: { url: '/images/products/cup.webp', alt: 'White cup', width: 400, height: 400 } }] };
  sdk.createClient.mockReset().mockResolvedValue({});
  sdk.createFields.mockReset().mockResolvedValue({
    tokenize: vi.fn().mockResolvedValue({ nonce: 'one-time-nonce' }), teardown: vi.fn().mockResolvedValue(),
    focus: vi.fn().mockResolvedValue(), on: vi.fn(), off: vi.fn(),
    setAttribute: vi.fn().mockResolvedValue(), setMessage: vi.fn(),
    getState: () => ({ fields: { number: { isValid: true }, expirationDate: { isValid: true }, cvv: { isValid: true } } }),
  });
  empty = false; failCart = false; failDetails = false; unavailable = false; signedIn = true; requests = [];
  previewStatus = 200;
  previewTotals = { subtotalMinor: 27995, deliveryMinor: 0, totalMinor: 27995 };
  previewGate = null;
  window.history.replaceState({}, '', '/checkout');
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    requests.push({ url, method: options.method || 'GET' });
    if (url === '/api/auth/me') return signedIn ? response({ user: { id: 'customer', firstName: 'Alex', role: 'customer' } }) : response({ message: 'Sign in' }, 401);
    if (url === '/api/cart') return failCart ? response({ message: 'Unavailable' }, 503) : response({
      items: empty ? [] : [{ id: 'item-1', productId: 'product-1', name: 'Everyday cup', options: 'Color: White', quantity: 2, priceMinor: 12500, lineTotalMinor: 25000, available: !unavailable }],
      itemCount: empty ? 0 : 2, subtotalMinor: empty ? 0 : 25000,
    });
    if (url === '/api/addresses') return failDetails ? response({}, 503) : response({ items: [address], defaultAddressId: address.id, selectedAddressId: null });
    if (url === '/api/payments/methods') return failDetails ? response({}, 503) : response({ items: [card, { ...card, token: 'card-2', brand: 'Mastercard', last4: '5678' }, { ...card, token: 'old-card', last4: '9999', expirationYear: '2020' }] });
    if (url === '/api/auth/csrf') return response({ csrfToken: 'csrf' });
    if (url === '/api/payments/client-token') return response({ clientToken: 'sandbox-client-token' });
    if (url === '/api/orders') {
      orderRequests.push(options);
      empty = true;
      return response({ order: savedOrder });
    }
    if (url === `/api/payments/orders/${savedOrder.id}/reconcile`) {
      savedOrder = { ...savedOrder, status: 'paid' };
      return response({ order: savedOrder, payment: { status: 'succeeded' } });
    }
    if (url === `/api/payments/orders/${savedOrder.id}`) {
      if (options.method === 'POST') {
        paymentRequests.push(options);
        if (payGate) await payGate;
      }
      if (paymentStatus === 'succeeded') savedOrder = { ...savedOrder, status: 'paid' };
      return response({ order: savedOrder, payment: { status: paymentStatus } }, paymentStatus === 'unknown' ? 202 : 200);
    }
    if (url === '/api/checkout/preview') {
      expect(options.method).toBe('POST');
      expect(JSON.parse(options.body)).toEqual({ addressId: address.id });
      if (previewGate) await previewGate;
      if (previewStatus === 200) return response({ items: [], deliveryAddress: address, currency: 'SEK', ...previewTotals });
      return response(previewStatus === 409 ? {
        message: 'Some items are no longer available in the requested quantity. Update your cart before continuing.',
        details: { unavailableItems: [{ itemId: 'item-1', name: 'Everyday cup' }] },
      } : { message: 'Checkout preview is not implemented yet.' }, previewStatus);
    }
    if (url === '/api/addresses/selected') return response({ items: [address], defaultAddressId: address.id, selectedAddressId: address.id });
    if (url === '/api/categories') return response({ items: [] });
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('reviews real cart and saved details, changes card locally, and never submits a purchase', async () => {
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByText('Deliver to Alex Shopper')).toBeVisible();
  expect(await screen.findByText('Visa ending in 1234')).toBeVisible();
  expect(screen.getByText('Everyday cup')).toBeVisible();
  const summary = within(screen.getByRole('complementary', { name: 'Order summary' }));
  await waitFor(() => expect(summary.getAllByText('279,95 kr')).toHaveLength(2));
  expect(summary.getByText('0,00 kr')).toBeVisible();
  expect(summary.getByText('Total')).toBeVisible();
  expect(summary.queryByText('250,00 kr')).not.toBeInTheDocument();
  expect(summary.getByRole('button', { name: /Confirm order and pay/ })).toBeEnabled();
  await user.click(within(screen.getByRole('region', { name: 'Payment method' })).getByRole('button', { name: 'Change' }));
  expect(screen.getByRole('radio', { name: /9999/ })).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: /Mastercard/ }));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByText('Mastercard ending in 5678')).toBeVisible();
  expect(requests.filter((request) => request.method !== 'GET')).toEqual([{ url: '/api/checkout/preview', method: 'POST' }]);
  expect(screen.queryByRole('button', { name: 'Check availability' })).not.toBeInTheDocument();
  await user.click(within(screen.getByRole('region', { name: 'Delivery address' })).getByRole('button', { name: 'Change' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Choose delivery address' }));
  await user.click(dialog.getByRole('button', { name: 'Use this address' }));
  expect(await screen.findByText('Deliver to Alex Shopper')).toBeVisible();
  expect(requests.filter((request) => request.method !== 'GET')).toEqual([
    { url: '/api/checkout/preview', method: 'POST' },
    { url: '/api/addresses/selected', method: 'PATCH' },
  ]);
});

test('empty cart offers browsing without a pay action', async () => {
  empty = true;
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Explore products' })).toHaveAttribute('href', '/products');
  expect(screen.queryByRole('button', { name: /Confirm order/ })).not.toBeInTheDocument();
  expect(requests.some((request) => request.url === '/api/checkout/preview')).toBe(false);
});

test('cart loading failure can be retried', async () => {
  failCart = true;
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t load your cart.');
  failCart = false;
  await user.click(screen.getByRole('button', { name: 'Retry cart' }));
  expect(await screen.findByText('Everyday cup')).toBeVisible();
});

test('detail failures stay visible and unavailable stock is flagged', async () => {
  failDetails = true; unavailable = true;
  render(<App />);
  expect(await screen.findByRole('button', { name: 'Retry cards' })).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Retry addresses' })).toBeVisible();
  expect(screen.getByText('Some items need your attention')).toBeVisible();
  expect(screen.getByRole('button', { name: /Confirm order/ })).toBeDisabled();
  expect(within(screen.getByRole('complementary', { name: 'Order summary' })).getByText('Choose a delivery address to see your total.')).toBeVisible();
});

test('signed-out checkout requires login with a return path', async () => {
  signedIn = false;
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(window.location.search).toBe('?next=%2Fcheckout');
});

test('automatically checks availability on arrival and flags the affected cart item', async () => {
  previewStatus = 409;
  render(<App />);
  await screen.findByText('Deliver to Alex Shopper');
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Some items need your attention');
  expect(within(alert).getByRole('link', { name: 'Update cart' })).toHaveAttribute('href', '/cart');
  expect(screen.getByText(/Unavailable in the requested quantity. Update this item/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Everyday cup' }).closest('li')).toHaveClass('checkout-item-unavailable');
  expect(requests.filter((request) => request.url === '/api/checkout/preview')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Check availability' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Confirm order and pay/ })).toBeDisabled();
  const summary = within(screen.getByRole('complementary', { name: 'Order summary' }));
  expect(summary.getByText('Your total is unavailable until checkout is checked again.')).toBeVisible();
  expect(summary.queryByText(/kr/)).not.toBeInTheDocument();
});

test('availability service failures show a retryable error without flagging any item', async () => {
  previewStatus = 503;
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('Deliver to Alex Shopper');
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t check availability. Please try again.');
  expect(screen.queryByText(/Update this item in your cart/)).not.toBeInTheDocument();
  const summary = within(screen.getByRole('complementary', { name: 'Order summary' }));
  expect(summary.queryByText(/kr/)).not.toBeInTheDocument();
  previewStatus = 200;
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  await waitFor(() => expect(summary.getAllByText('279,95 kr')).toHaveLength(2));
});

test('waits for preview totals and displays the returned delivery and total without recalculating', async () => {
  let release;
  previewGate = new Promise((resolve) => { release = resolve; });
  previewTotals = { subtotalMinor: 27995, deliveryMinor: 4900, totalMinor: 32895 };
  render(<App />);
  await screen.findByText('Deliver to Alex Shopper');
  const summary = within(screen.getByRole('complementary', { name: 'Order summary' }));
  expect(summary.getByText('Calculating your total…')).toBeVisible();
  expect(summary.queryByText(/kr/)).not.toBeInTheDocument();
  release();
  expect(await summary.findByText('328,95 kr')).toBeVisible();
  expect(summary.getByText('279,95 kr')).toBeVisible();
  expect(summary.getByText('49,00 kr')).toBeVisible();
  expect(summary.queryByText('Calculating your total…')).not.toBeInTheDocument();
});

test('creates an order before paying and prevents duplicate submission while payment is pending', async () => {
  const user = userEvent.setup();
  let release;
  payGate = new Promise((resolve) => { release = resolve; });
  render(<App />);
  const confirm = await screen.findByRole('button', { name: /Confirm order and pay/ });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.dblClick(confirm);
  await waitFor(() => expect(paymentRequests).toHaveLength(1));
  expect(orderRequests).toHaveLength(1);
  expect(JSON.parse(orderRequests[0].body)).toEqual({ addressId: address.id, expectedTotalMinor: 27995 });
  expect(JSON.parse(paymentRequests[0].body)).toEqual({ paymentMethodToken: card.token });
  expect(orderRequests[0].headers['Idempotency-Key']).toBeTruthy();
  expect(paymentRequests[0].headers['Idempotency-Key']).toBeTruthy();
  release();
  expect(await screen.findByRole('heading', { name: 'Thank you for your order!' })).toBeVisible();
  expect(window.location.pathname).toBe(`/checkout/success/${savedOrder.id}`);
  await waitFor(() => expect(sessionStorage.getItem('shoply-checkout:customer')).toBeNull());
});

test('a declined payment retries on the same order with a new payment key', async () => {
  const user = userEvent.setup();
  paymentStatus = 'declined';
  render(<App />);
  const confirm = await screen.findByRole('button', { name: /Confirm order and pay/ });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  const retry = await screen.findByRole('button', { name: 'Pay for this order' });
  await waitFor(() => expect(retry).toBeEnabled());
  paymentStatus = 'succeeded';
  await user.click(retry);
  expect(await screen.findByRole('heading', { name: 'Thank you for your order!' })).toBeVisible();
  expect(orderRequests).toHaveLength(1);
  expect(paymentRequests).toHaveLength(2);
  expect(paymentRequests[1].headers['Idempotency-Key']).not.toBe(paymentRequests[0].headers['Idempotency-Key']);
});

test('uncertain payment recovers after remount without sending another charge', async () => {
  const user = userEvent.setup();
  paymentStatus = 'unknown';
  const view = render(<App />);
  const confirm = await screen.findByRole('button', { name: /Confirm order and pay/ });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  expect(await screen.findByText(/Payment is awaiting confirmation/)).toBeVisible();
  view.unmount();
  render(<App />);
  const check = await screen.findByRole('button', { name: 'Check payment status' });
  await waitFor(() => expect(check).toBeEnabled());
  await user.click(check);
  expect(await screen.findByRole('heading', { name: 'Thank you for your order!' })).toBeVisible();
  expect(orderRequests).toHaveLength(1);
  expect(paymentRequests).toHaveLength(1);
});

test('new card is tokenized for a single payment without saving or persisting its nonce', async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Use a new card without saving' }));
  const use = await screen.findByRole('button', { name: 'Use this card' });
  await waitFor(() => expect(use).toBeEnabled());
  await user.click(use);
  expect(await screen.findByText(/New card ready for this payment/)).toBeVisible();
  const confirm = screen.getByRole('button', { name: /Confirm order and pay/ });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  expect(await screen.findByRole('heading', { name: 'Thank you for your order!' })).toBeVisible();
  expect(JSON.parse(paymentRequests[0].body)).toEqual({ paymentMethodNonce: 'one-time-nonce' });
  expect(requests.filter((item) => item.url === '/api/payments/methods' && item.method === 'POST')).toHaveLength(0);
  await waitFor(() => expect(sessionStorage.getItem('shoply-checkout:customer')).toBeNull());
});

test('recovers an order whose creation response was lost even though its cart is now empty', async () => {
  const user = userEvent.setup();
  empty = true;
  paymentStatus = 'declined';
  const orderKey = '22222222-2222-4222-8222-222222222222';
  sessionStorage.setItem('shoply-checkout:customer', JSON.stringify({
    orderKey, input: { addressId: address.id, expectedTotalMinor: 27995 },
  }));
  render(<App />);
  const recover = await screen.findByRole('button', { name: 'Recover order' });
  await user.click(recover);
  expect(await screen.findByRole('button', { name: 'Pay for this order' })).toBeVisible();
  expect(orderRequests).toHaveLength(1);
  expect(orderRequests[0].headers['Idempotency-Key']).toBe(orderKey);
  expect(paymentRequests).toHaveLength(0);
});

test('success URL reloads a paid order with its items, delivery address and totals', async () => {
  window.history.replaceState({}, '', `/checkout/success/${savedOrder.id}`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Thank you for your order!' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Your order' })).toBeVisible();
  expect(screen.getByText('Everyday cup')).toBeVisible();
  expect(screen.getByText('Color: White')).toBeVisible();
  expect(screen.getByRole('img', { name: 'White cup' })).toHaveAttribute('src', '/images/products/cup.webp');
  expect(screen.getByText('Testgatan 1')).toBeVisible();
  expect(screen.getByText('11122 Stockholm')).toBeVisible();
  expect(screen.getByText('Total paid')).toBeVisible();
  expect(screen.getByText('Free')).toBeVisible();
  expect(screen.getByText('Paid', { exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Start a new checkout' })).not.toBeInTheDocument();
  expect(orderRequests).toHaveLength(0);
  expect(paymentRequests).toHaveLength(0);
});

test('success URL does not show confirmation for pending or declined payments', async () => {
  paymentStatus = 'declined';
  window.history.replaceState({}, '', `/checkout/success/${savedOrder.id}`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'This payment isn’t confirmed yet' })).toBeVisible();
  expect(screen.queryByText('Thank you for your order!')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Return to checkout' })).toHaveAttribute('href', '/checkout');
  expect(paymentRequests).toHaveLength(0);
});

test('success page handles an unavailable order without leaking order data', async () => {
  window.history.replaceState({}, '', '/checkout/success/22222222-2222-4222-8222-222222222222');
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn((url, options) => url.includes('/api/payments/orders/')
    ? Promise.resolve(response({ message: 'Order not found.' }, 404)) : fetch(url, options)));
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'We couldn’t load this order' })).toBeVisible();
  expect(screen.getByText('This order could not be found in your account.')).toBeVisible();
  expect(screen.queryByText('Testgatan 1')).not.toBeInTheDocument();
});
