import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

let requests, fail, empty, currentOrders, cancelFailure, cancelRequests, releaseCancel, holdCancel, pendingReversal, cancellationInfo;
const orders = [{
  id: '11111111-1111-4111-8111-111111111111', status: 'paid', createdAt: '2026-11-23T12:00:00Z',
  totalMinor: 22900, deliveryAddress: { recipientName: 'Alex Shopper' },
  items: [{ id: 'item-1', name: 'Brown buckle belt', quantity: 1, unitPriceMinor: 22900,
    options: { description: 'Color: Brown' }, image: { url: '/images/products/belt.webp', alt: 'Brown belt', width: 400, height: 400 } }],
}, {
  id: '22222222-2222-4222-8222-222222222222', status: 'cancelled', createdAt: '2026-11-21T12:00:00Z',
  totalMinor: 10000, deliveryAddress: { recipientName: 'Alex Shopper' },
  items: [{ id: 'item-2', name: 'White cup', quantity: 2, unitPriceMinor: 5000, options: {} }],
}];
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  requests = []; fail = false; empty = false;
  currentOrders = structuredClone(orders); cancelFailure = false; cancelRequests = 0; holdCancel = false; releaseCancel = undefined;
  pendingReversal = false; cancellationInfo = undefined;
  window.history.replaceState({}, '', '/account/orders');
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url === '/api/auth/csrf') return response({ csrfToken: 'test-csrf-token' });
    if (url === '/api/auth/me') return response({ user: { id: 'customer', firstName: 'Alex', role: 'customer' } });
    if (url === '/api/categories') return response({ items: [] });
    if (url === '/api/cart') return response({ items: [], itemCount: 0 });
    if (url === '/api/addresses') return response({ items: [], defaultAddressId: null, selectedAddressId: null });
    if (url.startsWith('/api/orders?')) {
      requests.push(url);
      if (fail) return response({ message: 'Unavailable' }, 503);
      const q = new URL(url, 'http://localhost').searchParams.get('q') || '';
      const result = empty ? [] : currentOrders.filter((order) => order.id.includes(q) || order.items.some((item) => item.name.toLowerCase().includes(q.toLowerCase())));
      return response({ orders: result, pagination: { page: 1, limit: 20, total: result.length, totalPages: result.length ? 1 : 0 } });
    }
    const cancellation = url.match(/^\/api\/orders\/([^/]+)\/cancel$/);
    if (cancellation && options.method === 'POST') {
      cancelRequests += 1;
      expect(JSON.parse(options.body)).toEqual({});
      expect(options.headers['X-CSRF-Token']).toBe('test-csrf-token');
      if (holdCancel) await new Promise((resolve) => { releaseCancel = resolve; });
      if (cancelFailure) return response({ message: 'Payment is processing. Check payment status before cancelling.' }, 409);
      const order = currentOrders.find((item) => item.id === cancellation[1]);
      if (pendingReversal) {
        cancellationInfo = { id: 'cancellation-test', status: 'unknown', action: 'refund', amountMinor: order.totalMinor, currency: 'SEK' };
        return response({ order, cancellation: cancellationInfo }, 202);
      }
      order.status = 'cancelled';
      if (cancellationInfo) cancellationInfo = { ...cancellationInfo, status: 'completed' };
      return response({ order: { id: order.id, status: order.status } });
    }
    const detail = url.match(/^\/api\/orders\/([^/]+)$/);
    if (detail) {
      if (fail) return response({ message: 'Order unavailable' }, 503);
      const order = currentOrders.find((item) => item.id === detail[1]);
      return order ? response({ order, ...(cancellationInfo && { cancellation: cancellationInfo }) }) : response({ message: 'Order not found.' }, 404);
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('orders render persisted summaries and clearly disabled future actions', async () => {
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeVisible();
  expect(await screen.findByText('Brown buckle belt')).toBeVisible();
  expect(screen.getByText('Payment confirmed')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  expect(screen.queryByText('This order has been cancelled.')).not.toBeInTheDocument();
  const cancelledCard = screen.getByText('White cup').closest('article');
  for (const name of ['Cancel order', 'Track order', 'Write a product review']) {
    expect(within(cancelledCard).queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(within(cancelledCard).getByRole('link', { name: 'View cancellation details' })).toHaveAttribute('href', `/account/orders/${orders[1].id}/cancelled`);
  expect(screen.getByRole('img', { name: 'Brown belt' })).toHaveAttribute('src', '/images/products/belt.webp');
  const card = screen.getByText('Brown buckle belt').closest('article');
  expect(within(card).getByText('229,00 kr')).toBeVisible();
  expect(within(card).getByText('Alex Shopper')).toBeVisible();
  expect(within(card).getByRole('link', { name: 'View order information' })).toHaveAttribute('href', `/checkout/success/${orders[0].id}`);
  expect(within(card).getByRole('link', { name: 'Track order' })).toHaveAttribute('href', `/account/orders/${orders[0].id}/track`);
  expect(within(cancelledCard).queryByRole('link', { name: 'Track order' })).not.toBeInTheDocument();
  for (const name of ['Invoice']) {
    expect(within(card).getByRole('button', { name })).toBeDisabled();
  }
  expect(screen.queryByText('Reviews are coming soon.')).not.toBeInTheDocument();
  expect(within(card).getByRole('button', { name: 'Cancel order' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Buy again' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'View transactions' })).toBeDisabled();
});

test('delivered order items link to the matching product review section', async () => {
  currentOrders[0].status = 'delivered';
  currentOrders[0].items[0].productId = 'product-1';
  render(<App />);
  const action = await screen.findByRole('link', { name: 'Write a review' });
  expect(action).toHaveAttribute('href', '/products/product-1?review=write#reviews');
  expect(action.closest('.order-history-actions')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Delivered' })).toHaveClass('order-status-delivered');
  expect(screen.getByRole('link', { name: 'Brown buckle belt' })).toHaveAttribute('href', '/products/product-1');
  expect(screen.getByRole('link', { name: 'My reviews' })).toHaveAttribute('href', '/account/reviews');
});

test('track order navigation preserves the account layout and shows a clearly static preview', async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('link', { name: 'Track order' }));
  expect(await screen.findByRole('heading', { name: 'Your order is being prepared' })).toBeVisible();
  expect(window.location.pathname).toBe(`/account/orders/${orders[0].id}/track`);
  const sidebar = screen.getByRole('navigation', { name: 'Account navigation' });
  expect(within(sidebar).getByRole('link', { name: 'Orders' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Home/Account/Orders/Track order');
  expect(screen.getByText(/Static preview only/)).toBeVisible();
  expect(screen.getByText('Estimated delivery: to be announced')).toBeVisible();
  const steps = screen.getByRole('list', { name: 'Delivery progress preview' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(4);
  expect(within(steps).getByText('Processing').closest('li')).toHaveAttribute('aria-current', 'step');
  const timeline = screen.getByRole('list', { name: 'Shipment timeline preview' });
  expect(within(timeline).getAllByText('Pending')).toHaveLength(4);
  expect(timeline.querySelectorAll('time')).toHaveLength(1);
  expect(within(timeline).getByText('23 November 2026')).toHaveAttribute('dateTime', orders[0].createdAt);
  const summary = screen.getByRole('region', { name: 'Order summary' });
  expect(within(summary).getByText('Brown buckle belt')).toBeVisible();
  expect(within(summary).getByText('Qty 1')).toBeVisible();
  expect(within(summary).getByText('229,00 kr each')).toBeVisible();
  expect(within(summary).getByText('229,00 kr')).toBeVisible();
  expect(screen.getByText('Alex Shopper')).toBeVisible();
  expect(screen.getAllByText('Not available yet')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Copy tracking number' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Copy tracking number' })).toHaveAccessibleDescription('Available once shipped');
  expect(screen.queryByRole('button', { name: 'Contact support' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/products');
  expect(cancelRequests).toBe(0);
  expect(fetch.mock.calls.filter(([url]) => url.startsWith('/api/orders')).every(([url]) => url.startsWith('/api/orders?'))).toBe(true);
});

test('a direct tracking visit uses existing order search and displays the saved shipping address', async () => {
  currentOrders[0].deliveryAddress = { recipientName: 'Alex Shopper', addressLine1: 'Example Street 12', addressLine2: 'Apartment 4', postalCode: '111 22', city: 'Stockholm', countryCode: 'SE' };
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/track`);
  render(<App />);
  await screen.findByRole('heading', { name: 'Shipment timeline' });
  expect(screen.getByText('Example Street 12')).toBeVisible();
  expect(screen.getByText('Apartment 4')).toBeVisible();
  expect(screen.getByText('111 22 Stockholm')).toBeVisible();
  expect(screen.getByText('Sweden')).toBeVisible();
  expect(requests).toHaveLength(1);
  const params = new URL(requests[0], 'http://localhost').searchParams;
  expect(params.get('q')).toBe(orders[0].id);
  expect(params.get('period')).toBe('all');
});

test('cancelled orders never display a tracker on a direct visit', async () => {
  window.history.replaceState({}, '', `/account/orders/${orders[1].id}/track`);
  render(<App />);
  expect(await screen.findByText('This order was cancelled, so there is nothing to track')).toBeVisible();
  expect(screen.queryByRole('list', { name: 'Delivery progress preview' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View cancellation details' })).toHaveAttribute('href', `/account/orders/${orders[1].id}/cancelled`);
  await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
  expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeVisible();
});

test('missing or unowned orders show the unavailable state without a tracker', async () => {
  window.history.replaceState({}, '', '/account/orders/33333333-3333-4333-8333-333333333333/track');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Order not found' })).toBeVisible();
  expect(screen.queryByRole('list', { name: 'Delivery progress preview' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/account/orders');
});

test('tracking order load errors can retry the existing history query', async () => {
  fail = true;
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/track`);
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable');
  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Retry order' }));
  expect(await screen.findByRole('heading', { name: 'Shipment timeline' })).toBeVisible();
});

test('shipped tracking shows saved carrier, shipment date and working copy without live updates', async () => {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  currentOrders[0].status = 'shipped';
  currentOrders[0].shipment = { carrier: 'PostNord', trackingNumber: 'SAVED-123', shippedAt: '2026-11-27T12:00:00Z' };
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/track`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Your order has shipped' })).toBeVisible();
  expect(screen.getByText('PostNord')).toBeVisible();
  expect(screen.getByText('SAVED-123')).toBeVisible();
  expect(screen.queryByText(/Static preview only/)).not.toBeInTheDocument();
  const steps = screen.getByRole('list', { name: 'Delivery progress' });
  expect(within(steps).getByText('Shipped').closest('li')).toHaveAttribute('aria-current', 'step');
  const timeline = screen.getByRole('list', { name: 'Saved shipment events' });
  expect(within(timeline).getByText('27 November 2026')).toHaveAttribute('dateTime', '2026-11-27T12:00:00Z');
  expect(within(timeline).getByText('Pending')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Copy tracking number' }));
  expect(writeText).toHaveBeenCalledWith('SAVED-123');
  expect(await screen.findByText('Tracking number copied.')).toBeVisible();
  expect(fetch.mock.calls.every(([, options]) => !options.method || options.method === 'GET')).toBe(true);
  writeText.mockRestore();
});

test.each(['2026-12-03T12:00:00Z', null])('delivered tracking completes progress and timeline with an honest delivery date: %s', async (deliveredAt) => {
  currentOrders[0].status = 'delivered';
  currentOrders[0].shipment = { carrier: 'PostNord', trackingNumber: 'SAVED-123', shippedAt: '2026-11-27T12:00:00Z', deliveredAt };
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/track`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Your order is marked as delivered' })).toBeVisible();
  expect(screen.queryByText('Estimated delivery: to be announced')).not.toBeInTheDocument();
  const steps = screen.getByRole('list', { name: 'Delivery progress' });
  expect(within(steps).getAllByText('Completed')).toHaveLength(4);
  expect(within(steps).getByText('Delivered').closest('li')).toHaveClass('track-step-complete');
  const timeline = screen.getByRole('list', { name: 'Saved shipment events' });
  const deliveredEvent = within(timeline).getByRole('heading', { name: 'Delivered' }).closest('li');
  expect(deliveredEvent).toHaveClass('track-timeline-complete');
  expect(within(timeline).queryByText('Pending')).not.toBeInTheDocument();
  if (deliveredAt) {
    expect(within(deliveredEvent).getByText('3 December 2026')).toHaveAttribute('dateTime', deliveredAt);
    expect(screen.getByText(/Delivery recorded on/)).toBeVisible();
  } else {
    expect(within(deliveredEvent).getByText('Delivery date not recorded.')).toBeVisible();
    expect(deliveredEvent.querySelector('time')).toBeNull();
  }
  expect(screen.getByText('Not recorded', { exact: true })).toBeVisible();
  expect(screen.queryByText('(placeholder)')).not.toBeInTheDocument();
});

test('tracking copy failure offers manual copying without changing shipment status', async () => {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard unavailable'));
  currentOrders[0].status = 'shipped';
  currentOrders[0].shipment = { carrier: 'PostNord', trackingNumber: 'SAVED-123', shippedAt: '2026-11-27T12:00:00Z' };
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/track`);
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Copy tracking number' }));
  expect(await screen.findByText('Copy is unavailable. Select the tracking number above to copy it manually.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Your order has shipped' })).toBeVisible();
  writeText.mockRestore();
});

test('storefront header hides scrolling down and returns scrolling up or near the top', async () => {
  vi.stubGlobal('scrollY', 0);
  const { unmount } = render(<App />);
  await screen.findByText('Brown buckle belt');
  const header = screen.getByRole('link', { name: 'Shoply home' }).closest('header');
  expect(header).not.toHaveClass('is-hidden');
  vi.stubGlobal('scrollY', 300);
  fireEvent.scroll(window);
  expect(header).toHaveClass('is-hidden');
  vi.stubGlobal('scrollY', 280);
  fireEvent.scroll(window);
  expect(header).not.toHaveClass('is-hidden');
  vi.stubGlobal('scrollY', 400);
  fireEvent.scroll(window);
  expect(header).toHaveClass('is-hidden');
  vi.stubGlobal('scrollY', 40);
  fireEvent.scroll(window);
  expect(header).not.toHaveClass('is-hidden');
  unmount();
});

test('search, date range and unsent view are stored in the URL and sent to the API', async () => {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('Brown buckle belt');
  await user.type(screen.getByRole('searchbox', { name: 'Search all orders' }), 'belt');
  await user.click(screen.getByRole('button', { name: 'Search orders' }));
  await waitFor(() => expect(requests.at(-1)).toContain('q=belt'));
  expect(window.location.search).toContain('q=belt');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Order date range' }), 'all');
  await waitFor(() => expect(requests.at(-1)).toContain('period=all'));
  await user.click(screen.getByRole('button', { name: 'Not yet sent' }));
  await waitFor(() => expect(requests.at(-1)).toContain('tab=unsent'));
  expect(screen.getByRole('button', { name: 'Not yet sent' })).toHaveAttribute('aria-current', 'page');
});

test('empty and failed order history have useful recovery states', async () => {
  fail = true;
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t load your orders');
  fail = false; empty = true;
  await user.click(screen.getByRole('button', { name: 'Retry orders' }));
  expect(await screen.findByRole('heading', { name: 'No orders yet.' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Explore products' })).toHaveAttribute('href', '/products');
});

test('unpaid cancellation asks for confirmation and dismissing keeps the order', async () => {
  currentOrders[0].status = 'pending_payment';
  render(<App />);
  const card = (await screen.findByText('Brown buckle belt')).closest('article');
  await userEvent.click(within(card).getByRole('button', { name: 'Cancel order' }));
  const dialog = screen.getByRole('dialog', { name: 'Cancel this order?' });
  expect(within(dialog).getByText(/entire order/)).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Keep order' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(cancelRequests).toBe(0);
});

test('cancellation prevents duplicate submissions and navigates only after server confirmation', async () => {
  currentOrders[0].status = 'pending_payment'; holdCancel = true;
  render(<App />);
  const card = (await screen.findByText('Brown buckle belt')).closest('article');
  await userEvent.click(within(card).getByRole('button', { name: 'Cancel order' }));
  const dialog = screen.getByRole('dialog');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel order' }));
  await waitFor(() => expect(cancelRequests).toBe(1));
  expect(within(dialog).getByRole('button', { name: 'Cancelling…' })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Keep order' })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelling…' }));
  expect(window.location.pathname).toBe('/account/orders');
  releaseCancel();
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
  expect(window.location.pathname).toBe(`/account/orders/${orders[0].id}/cancelled`);
  expect(screen.getByRole('link', { name: 'Continue shopping' })).toHaveAttribute('href', '/products');
  expect(cancelRequests).toBe(1);
});

test('payment conflicts stay in the dialog and allow retry without a success redirect', async () => {
  currentOrders[0].status = 'pending_payment'; cancelFailure = true;
  render(<App />);
  const card = (await screen.findByText('Brown buckle belt')).closest('article');
  await userEvent.click(within(card).getByRole('button', { name: 'Cancel order' }));
  await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel order' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Payment is processing');
  expect(window.location.pathname).toBe('/account/orders');
  cancelFailure = false;
  await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel order' }));
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
});

test('opening the confirmation URL loads the saved status and never falsely claims cancellation', async () => {
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/cancelled`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'This order has not been cancelled' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Your order has been cancelled' })).not.toBeInTheDocument();
  expect(cancelRequests).toBe(0);
});

test('confirmation survives refresh and can recover from a failed status lookup', async () => {
  window.history.replaceState({}, '', `/account/orders/${orders[1].id}/cancelled`);
  fail = true;
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Order unavailable');
  fail = false;
  await userEvent.click(screen.getByRole('button', { name: 'Retry order' }));
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
  expect(cancelRequests).toBe(0);
});

test('paid cancellation explains payment reversal and supports pending status recovery', async () => {
  pendingReversal = true;
  render(<App />);
  const card = (await screen.findByText('Brown buckle belt')).closest('article');
  await userEvent.click(within(card).getByRole('button', { name: 'Cancel order' }));
  expect(within(screen.getByRole('dialog')).getByText(/payment void or full refund/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel order' }));
  expect(await screen.findByRole('heading', { name: 'Cancellation awaiting confirmation' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Your order has been cancelled' })).not.toBeInTheDocument();
  pendingReversal = false;
  await userEvent.click(screen.getByRole('button', { name: 'Check cancellation status' }));
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
  const refundPanel = screen.getByRole('region', { name: 'Refund submitted' });
  expect(within(refundPanel).getByText('229,00 kr')).toBeVisible();
  expect(within(refundPanel).getByText('Bank processing is still required; this does not confirm the money has reached your account.')).toBeVisible();
  expect(screen.getByRole('region', { name: 'What happens next' })).toBeVisible();
  const summary = screen.getByRole('region', { name: 'Order summary' });
  expect(within(summary).getByText('Brown buckle belt')).toBeVisible();
  expect(within(summary).getByText('Qty 1', { exact: false })).toBeVisible();
  expect(within(summary).getByText('229,00 kr')).toBeVisible();
  expect(cancelRequests).toBe(2);
});

test('voided cancellation details survive refresh without claiming a refund was paid', async () => {
  window.history.replaceState({}, '', `/account/orders/${orders[1].id}/cancelled`);
  cancellationInfo = { status: 'completed', action: 'void', amountMinor: 10000, currency: 'SEK' };
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
  expect(screen.getByText(/Your payment was voided/)).toBeVisible();
  expect(screen.queryByText(/Refund submitted/)).not.toBeInTheDocument();
});

test('failed reversals keep the order active and present an explicit cancellation retry', async () => {
  window.history.replaceState({}, '', `/account/orders/${orders[0].id}/cancelled`);
  cancellationInfo = { status: 'failed', action: 'refund', amountMinor: 22900, currency: 'SEK' };
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Cancellation awaiting confirmation' })).toBeVisible();
  expect(screen.getByText(/provider declined the reversal/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Retry cancellation' }));
  expect(await screen.findByRole('heading', { name: 'Your order has been cancelled' })).toBeVisible();
});
