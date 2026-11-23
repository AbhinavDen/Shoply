import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

let requests, fail, empty;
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
  window.history.replaceState({}, '', '/account/orders');
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/auth/me') return response({ user: { id: 'customer', firstName: 'Alex', role: 'customer' } });
    if (url === '/api/categories') return response({ items: [] });
    if (url === '/api/cart') return response({ items: [], itemCount: 0 });
    if (url === '/api/addresses') return response({ items: [], defaultAddressId: null, selectedAddressId: null });
    if (url.startsWith('/api/orders?')) {
      requests.push(url);
      if (fail) return response({ message: 'Unavailable' }, 503);
      const q = new URL(url, 'http://localhost').searchParams.get('q') || '';
      const result = empty ? [] : orders.filter((order) => order.items.some((item) => item.name.toLowerCase().includes(q.toLowerCase())));
      return response({ orders: result, pagination: { page: 1, limit: 20, total: result.length, totalPages: result.length ? 1 : 0 } });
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
  expect(screen.getByText('This order has been cancelled.')).toBeVisible();
  expect(screen.getByRole('img', { name: 'Brown belt' })).toHaveAttribute('src', '/images/products/belt.webp');
  const card = screen.getByText('Brown buckle belt').closest('article');
  expect(within(card).getByText('229,00 kr')).toBeVisible();
  expect(within(card).getByText('Alex Shopper')).toBeVisible();
  expect(within(card).getByRole('link', { name: 'View order information' })).toHaveAttribute('href', `/checkout/success/${orders[0].id}`);
  for (const name of ['Invoice', 'Get product support', 'Leave seller feedback', 'Write a product review']) {
    expect(within(card).getByRole('button', { name })).toBeDisabled();
  }
  expect(screen.getByRole('button', { name: 'Buy again' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'View transactions' })).toBeDisabled();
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
