import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

const id = '11111111-1111-4111-8111-111111111111';
const order = {
  id, status: 'shipped', currency: 'SEK', totalMinor: 22900, subtotalMinor: 22900, deliveryMinor: 0,
  createdAt: '2026-11-23T12:00:00Z', updatedAt: '2026-11-24T12:00:00Z', itemCount: 1, paymentStatus: 'succeeded',
  customer: { id: 'customer', firstName: 'Alex', lastName: 'Shopper', email: 'alex@example.com' },
  deliveryAddress: { recipientName: 'Alex Shopper', addressLine1: 'Testgatan 1', postalCode: '11122', city: 'Stockholm', countryCode: 'SE' },
  items: [{ id: 'item-1', name: 'Belt snapshot', sku: 'BELT-1', quantity: 1, cancelledQuantity: 0, unitPriceMinor: 22900, options: { description: 'Color: Brown' } }],
  payments: [{ id: 'payment-1', status: 'succeeded', amountMinor: 22900, currency: 'SEK', createdAt: '2026-11-23T12:00:00Z' }],
  reversals: [],
};
let calls, fail, empty, total, role, missing, hold, release;
let currentOrder, shippingRequests, shippingFail, holdShip, releaseShip;
let correctionRequests, correctionKeys, correctionFailure, holdCorrection, releaseCorrection;
let deliveryRequests, deliveryFailure, holdDelivery, releaseDelivery;
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  calls = []; fail = false; empty = false; total = 1; role = 'admin'; missing = false; hold = false; release = undefined;
  currentOrder = structuredClone(order); shippingRequests = 0; shippingFail = false; holdShip = false; releaseShip = undefined;
  correctionRequests = 0; correctionKeys = []; correctionFailure = null; holdCorrection = false; releaseCorrection = undefined;
  deliveryRequests = 0; deliveryFailure = null; holdDelivery = false; releaseDelivery = undefined;
  window.history.replaceState({}, '', '/admin/orders');
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/auth/me') return response({ user: { id: 'staff', firstName: 'Staff', role } });
    if (url === '/api/auth/csrf') return response({ csrfToken: 'shipment-csrf' });
    if (url === `/api/admin/orders/${id}/deliver` && options.method === 'POST') {
      deliveryRequests += 1;
      expect(options.headers['X-CSRF-Token']).toBe('shipment-csrf');
      expect(JSON.parse(options.body)).toEqual({});
      if (holdDelivery) await new Promise((resolve) => { releaseDelivery = resolve; });
      if (deliveryFailure) return response({ message: 'Delivery could not be saved. Try again.' }, deliveryFailure);
      currentOrder.status = 'delivered';
      currentOrder.shipment = { ...currentOrder.shipment, deliveredAt: '2026-12-03T12:00:00Z', deliveredBy: 'staff' };
      return response({ order: { id, status: currentOrder.status, shipment: currentOrder.shipment } });
    }
    if (url === `/api/admin/orders/${id}/shipment` && options.method === 'PATCH') {
      correctionRequests += 1;
      correctionKeys.push(options.headers['Idempotency-Key']);
      expect(options.headers['X-CSRF-Token']).toBe('shipment-csrf');
      expect(options.headers['Idempotency-Key']).toMatch(/^[\da-f-]{36}$/i);
      const input = JSON.parse(options.body);
      expect(Object.keys(input).sort()).toEqual(['carrier', 'expectedVersion', 'reason', 'trackingNumber']);
      if (holdCorrection) await new Promise((resolve) => { releaseCorrection = resolve; });
      if (correctionFailure) return response({ message: correctionFailure === 409 ? 'Another admin changed this shipment.' : 'Response unavailable. Retry the same correction.' }, correctionFailure);
      const previous = currentOrder.shipment;
      currentOrder.shipment = { ...previous, carrier: input.carrier, trackingNumber: input.trackingNumber, version: previous.version + 1 };
      currentOrder.shipmentCorrections = [{ id: 'correction-1', previousCarrier: previous.carrier, previousTrackingNumber: previous.trackingNumber,
        carrier: input.carrier, trackingNumber: input.trackingNumber, reason: input.reason, version: currentOrder.shipment.version,
        adminName: 'Staff Admin', createdAt: '2026-11-27T13:00:00Z' }, ...(currentOrder.shipmentCorrections || [])];
      return response({ order: { id, status: currentOrder.status, shipment: currentOrder.shipment }, correctionId: 'correction-1' });
    }
    if (url === `/api/admin/orders/${id}/ship` && options.method === 'POST') {
      shippingRequests += 1;
      expect(options.headers['X-CSRF-Token']).toBe('shipment-csrf');
      const input = JSON.parse(options.body);
      expect(Object.keys(input).sort()).toEqual(['carrier', 'trackingNumber']);
      if (holdShip) await new Promise((resolve) => { releaseShip = resolve; });
      if (shippingFail) return response({ message: 'A pending cancellation prevents shipping.' }, 409);
      currentOrder.status = 'shipped';
      currentOrder.shipment = { ...input, shippedAt: '2026-11-27T12:00:00Z', shippedBy: 'staff' };
      return response({ order: { id, status: currentOrder.status, shipment: currentOrder.shipment } });
    }
    if (url.startsWith('/api/admin/orders?')) {
      if (hold) await new Promise((resolve) => { release = resolve; });
      if (fail) return response({ message: 'Orders temporarily unavailable.' }, 503);
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') || 1);
      return response({ orders: empty ? [] : [currentOrder], pagination: { page, limit: 20, total: empty ? 0 : total, totalPages: Math.ceil(total / 20) } });
    }
    if (url === `/api/admin/orders/${id}`) {
      if (missing) return response({ message: 'Order not found.' }, 404);
      if (fail) return response({ message: 'Order temporarily unavailable.' }, 503);
      return response({ order: currentOrder });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('admin orders show real summaries, active navigation and read-only actions', async () => {
  render(<App />);
  const table = await screen.findByRole('table');
  expect(within(table).getByRole('rowheader', { name: /#11111111/ })).toBeVisible();
  expect(within(table).getByText('Alex Shopper')).toBeVisible();
  expect(within(table).getByText('alex@example.com')).toBeVisible();
  expect(within(table).getByText('229,00 kr')).toBeVisible();
  expect(within(table).getByText('Succeeded')).toBeVisible();
  expect(within(table).getByText('Shipped')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Orders', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('heading', { level: 1, name: 'Orders', exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: /refund|cancel|ship order/i })).not.toBeInTheDocument();
  expect(calls.every(({ options }) => !options.method || options.method === 'GET')).toBe(true);
});

test('search and both status filters persist in URL and reset pagination', async () => {
  window.history.replaceState({}, '', '/admin/orders?page=2');
  render(<App />);
  await screen.findByRole('table');
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search orders' }), 'Alex');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Order status' }), 'shipped');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Payment status' }), 'succeeded');
  await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(calls.at(-1).url).toContain('q=Alex'));
  expect(window.location.search).toContain('status=shipped');
  expect(window.location.search).toContain('paymentStatus=succeeded');
  expect(window.location.search).not.toContain('page=2');
  await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(window.location.search).toBe('');
});

test('pagination requests the next page and respects first and last page boundaries', async () => {
  total = 21;
  render(<App />);
  await screen.findByRole('table');
  expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2 of 2')).toBeVisible();
  expect(window.location.search).toContain('page=2');
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(await screen.findByText('Page 1 of 2')).toBeVisible();
});

test('details show purchased snapshots, saved address and payment history and preserve list filters', async () => {
  window.history.replaceState({}, '', '/admin/orders?q=Alex&status=shipped');
  render(<App />);
  await userEvent.click(await screen.findByRole('link', { name: 'View order #11111111' }));
  expect(await screen.findByRole('heading', { name: 'Order #11111111' })).toBeVisible();
  expect(screen.getByText('Belt snapshot')).toBeVisible();
  expect(screen.getByText('Color: Brown')).toBeVisible();
  expect(screen.getByText('Testgatan 1')).toBeVisible();
  const payments = screen.getByRole('region', { name: 'Payment details' });
  expect(within(payments).getByRole('list')).toHaveTextContent('Succeeded');
  expect(within(payments).getByText('229,00 kr')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/admin/orders?q=Alex&status=shipped');
  await userEvent.click(screen.getByRole('link', { name: 'Back to orders' }));
  expect(await screen.findByRole('table')).toBeVisible();
  expect(calls.every(({ options }) => !options.method || options.method === 'GET')).toBe(true);
});

test('direct details URL works and missing orders have a clear recovery link', async () => {
  missing = true;
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Order not found' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/admin/orders');
});

test('list errors retry successfully and filtered empty states can reset', async () => {
  fail = true;
  window.history.replaceState({}, '', '/admin/orders?q=missing');
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Orders temporarily unavailable.');
  fail = false; empty = true;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'No matching orders' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Show all orders' }));
  expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeVisible();
});

test('order loading state remains visible while the request is pending', async () => {
  hold = true;
  render(<App />);
  expect(await screen.findByText('Loading orders…')).toBeVisible();
  hold = false; release();
  expect(await screen.findByRole('table')).toBeVisible();
});

test('customer role cannot access admin orders or issue admin requests', async () => {
  role = 'customer';
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Admin access required' })).toBeVisible();
  expect(calls.some(({ url }) => url.startsWith('/api/admin/'))).toBe(false);
});

async function openShipmentReview() {
  await screen.findByRole('button', { name: 'Mark as shipped' });
  await userEvent.type(screen.getByRole('textbox', { name: 'Carrier' }), ' PostNord ');
  await userEvent.type(screen.getByRole('textbox', { name: 'Tracking number' }), ' ABC-123 ');
  await userEvent.click(screen.getByRole('button', { name: 'Mark as shipped' }));
  return screen.getByRole('dialog', { name: 'Confirm shipment' });
}

test('shipping requires review and closing the dialog sends nothing', async () => {
  currentOrder.status = 'paid';
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  const dialog = await openShipmentReview();
  expect(within(dialog).getByText('PostNord')).toBeVisible();
  expect(within(dialog).getByText('ABC-123')).toBeVisible();
  expect(shippingRequests).toBe(0);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(shippingRequests).toBe(0);
});

test('confirming shipping sends trimmed details once and displays the persisted shipment', async () => {
  currentOrder.status = 'confirmed'; holdShip = true;
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  const dialog = await openShipmentReview();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm shipment' }));
  await waitFor(() => expect(shippingRequests).toBe(1));
  expect(within(dialog).getByRole('button', { name: 'Saving shipment…' })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Go back' })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Saving shipment…' }));
  expect(shippingRequests).toBe(1);
  releaseShip();
  expect(await screen.findByText('Shipment recorded')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByText('ABC-123')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Mark as shipped' })).not.toBeInTheDocument();
  const request = calls.find(({ url }) => url.endsWith('/ship'));
  expect(JSON.parse(request.options.body)).toEqual({ carrier: 'PostNord', trackingNumber: 'ABC-123' });
  expect(shippingRequests).toBe(1);
});

test('shipping conflicts remain visible in confirmation and allow a safe retry', async () => {
  currentOrder.status = 'paid'; shippingFail = true;
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  const dialog = await openShipmentReview();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm shipment' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('A pending cancellation prevents shipping.');
  expect(screen.queryByText('Shipment recorded')).not.toBeInTheDocument();
  shippingFail = false;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm shipment' }));
  expect(await screen.findByText('Shipment recorded')).toBeVisible();
  expect(shippingRequests).toBe(2);
});

test.each([
  { status: 'pending_payment', paymentStatus: 'not_recorded', reversals: [] },
  { status: 'paid', paymentStatus: 'processing', reversals: [] },
  { status: 'cancelled', paymentStatus: 'succeeded', reversals: [] },
  { status: 'paid', paymentStatus: 'succeeded', reversals: [{ id: 'rev', status: 'requested', action: null, createdAt: '2026-11-27T12:00:00Z', amountMinor: 22900 }] },
])('shipping controls are unavailable for an ineligible order: %j', async (values) => {
  Object.assign(currentOrder, values);
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  expect(await screen.findByText(/This order is not eligible/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Mark as shipped' })).not.toBeInTheDocument();
  expect(shippingRequests).toBe(0);
});

test('shipment details survive a direct visit', async () => {
  currentOrder.shipment = { carrier: 'PostNord', trackingNumber: 'SAVED-456', shippedAt: '2026-11-27T12:00:00Z', shippedBy: 'staff' };
  window.history.replaceState({}, '', `/admin/orders/${id}`);
  render(<App />);
  expect(await screen.findByText('Shipment recorded')).toBeVisible();
  expect(screen.getByText('SAVED-456')).toBeVisible();
  expect(shippingRequests).toBe(0);
});

function savedShipment() {
  currentOrder.shipment = { carrier: 'PostNord', trackingNumber: 'OLD-123', shippedAt: '2026-11-27T12:00:00Z', shippedBy: 'staff', version: 1 };
  window.history.replaceState({}, '', `/admin/orders/${id}`);
}

test('delivery confirmation can be cancelled without sending a request', async () => {
  savedShipment(); render(<App />);
  const trigger = await screen.findByRole('button', { name: 'Mark as delivered' });
  await userEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Confirm delivery' });
  expect(within(dialog).getByText(/manual update/)).toBeVisible();
  expect(deliveryRequests).toBe(0);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Go back' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(deliveryRequests).toBe(0);
});

test('delivery confirmation prevents duplicate submissions and refreshes the saved status', async () => {
  savedShipment(); holdDelivery = true; render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Mark as delivered' }));
  const dialog = screen.getByRole('dialog', { name: 'Confirm delivery' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm delivery' }));
  await waitFor(() => expect(deliveryRequests).toBe(1));
  expect(within(dialog).getByRole('button', { name: 'Saving delivery…' })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Go back' })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Saving delivery…' }));
  expect(deliveryRequests).toBe(1);
  releaseDelivery();
  expect(await screen.findByText(/Delivery recorded manually/)).toBeVisible();
  expect(screen.getByText('Delivered', { exact: true })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Mark as delivered' })).not.toBeInTheDocument();
  expect(screen.getByText('OLD-123', { selector: 'dd' })).toBeVisible();
});

test('delivery errors remain visible and allow a safe retry', async () => {
  savedShipment(); deliveryFailure = 503; render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Mark as delivered' }));
  const dialog = screen.getByRole('dialog', { name: 'Confirm delivery' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm delivery' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Delivery could not be saved');
  deliveryFailure = null;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm delivery' }));
  expect(await screen.findByText(/Delivery recorded manually/)).toBeVisible();
  expect(deliveryRequests).toBe(2);
});

test.each(['pending_payment', 'paid', 'confirmed', 'cancelled', 'expired', 'delivered'])(
  'delivery controls are unavailable for %s orders', async (status) => {
    savedShipment(); currentOrder.status = status; render(<App />);
    await screen.findByRole('heading', { name: 'Shipment', exact: true });
    expect(screen.queryByRole('button', { name: 'Mark as delivered' })).not.toBeInTheDocument();
    expect(deliveryRequests).toBe(0);
  },
);

test('saved delivery survives a direct visit', async () => {
  savedShipment(); currentOrder.status = 'delivered';
  currentOrder.shipment.deliveredAt = '2026-12-03T12:00:00Z';
  render(<App />);
  expect(await screen.findByText(/Delivery recorded manually/)).toBeVisible();
  expect(screen.getByText('Delivered', { exact: true })).toBeVisible();
  expect(document.querySelector('time[datetime="2026-12-03T12:00:00Z"]')).toBeVisible();
  expect(deliveryRequests).toBe(0);
});

async function reviewCorrection() {
  await userEvent.click(await screen.findByRole('button', { name: 'Edit shipment' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit shipment' });
  await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Tracking number' }));
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Tracking number' }), ' CORRECT-456 ');
  await userEvent.type(within(dialog).getByRole('textbox', { name: 'Reason for correction' }), ' Fix tracking number ');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Review correction' }));
  return screen.getByRole('dialog', { name: 'Confirm shipment correction' });
}

test('shipment corrections require review and closing confirmation sends nothing', async () => {
  savedShipment(); render(<App />);
  const dialog = await reviewCorrection();
  expect(within(dialog).getByText('CORRECT-456')).toBeVisible();
  expect(within(dialog).getByText('Fix tracking number')).toBeVisible();
  expect(correctionRequests).toBe(0);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(correctionRequests).toBe(0);
});

test('confirmed corrections prevent duplicate submits and refresh authoritative details/history', async () => {
  savedShipment(); holdCorrection = true; render(<App />);
  const dialog = await reviewCorrection();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm correction' }));
  await waitFor(() => expect(correctionRequests).toBe(1));
  expect(within(dialog).getByRole('button', { name: 'Saving correction…' })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Go back' })).toBeDisabled();
  releaseCorrection();
  expect(await screen.findByText('Shipment details updated.')).toBeVisible();
  expect(screen.getByText('CORRECT-456', { selector: 'dd' })).toBeVisible();
  expect(currentOrder.shipment.shippedAt).toBe('2026-11-27T12:00:00Z');
  expect(currentOrder.shipment.shippedBy).toBe('staff');
  const sent = calls.find(({ url, options }) => url.endsWith('/shipment') && options.method === 'PATCH');
  expect(JSON.parse(sent.options.body)).toEqual({ carrier: 'PostNord', trackingNumber: 'CORRECT-456', reason: 'Fix tracking number', expectedVersion: 1 });
  await userEvent.click(screen.getByText('Correction history · latest 1'));
  expect(screen.getByText('Version 2')).toBeVisible();
  expect(screen.getByText('Fix tracking number')).toBeVisible();
  expect(correctionRequests).toBe(1);
});

test('uncertain correction retries reuse the same idempotency key', async () => {
  savedShipment(); correctionFailure = 503; render(<App />);
  const dialog = await reviewCorrection();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm correction' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Response unavailable');
  correctionFailure = null;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm correction' }));
  await screen.findByText('Shipment details updated.');
  expect(correctionKeys).toHaveLength(2); expect(correctionKeys[0]).toBe(correctionKeys[1]);
});

test('a stale correction cannot be confirmed again until the latest details are reloaded', async () => {
  savedShipment(); correctionFailure = 409; render(<App />);
  const dialog = await reviewCorrection();
  currentOrder.shipment = { ...currentOrder.shipment, trackingNumber: 'OTHER-ADMIN', version: 2 };
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm correction' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Another admin changed');
  expect(within(dialog).getByRole('button', { name: 'Confirm correction' })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload latest details' }));
  expect(await screen.findByText('OTHER-ADMIN')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(correctionRequests).toBe(1);
});
