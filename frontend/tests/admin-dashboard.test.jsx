import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';
import { dashboardFixture } from './fixtures/dashboard';

let data, fail, calls, role;
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  data = dashboardFixture(); fail = false; calls = []; role = 'admin';
  window.history.replaceState({}, '', '/admin');
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    calls.push(url);
    if (url === '/api/auth/me') return response({ user: { id: 'staff', firstName: 'Alex', role } });
    if (url.startsWith('/api/admin/dashboard?')) return fail ? response({ message: 'Dashboard unavailable.' }, 503) : response(data);
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('empty dashboard shows real zero metrics and actionable empty states', async () => {
  render(<App />);
  expect(await screen.findByRole('region', { name: 'Store metrics' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'No orders in this period' })).toBeVisible();
  expect(screen.getByText('Your store has no orders yet.')).toBeVisible();
  expect(screen.getByText('No active variants need restocking.')).toBeVisible();
  expect(screen.getByRole('link', { name: /Create product/ })).toHaveAttribute('href', '/admin/products/new');
  expect(screen.getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('dashboard renders recorded metrics, daily chart/table, recent orders and stock links', async () => {
  data.orders.total = 4; data.orders.customers = 2; data.orders.readyToShip = 1;
  data.orders.daily = [{ date: '2026-11-26', count: 1 }, { date: '2026-11-27', count: 3 }];
  data.orders.statuses = [{ status: 'paid', count: 4 }];
  data.payments.successfulPaymentsMinor = 49900;
  data.products.active = 8; data.products.total = 10; data.products.lowStock = 1; data.products.outOfStock = 0;
  data.products.stockAlerts = [{ productId: 'product-1', name: 'Belt', sku: 'BELT-1', quantity: 3 }];
  data.orders.recent = [{ id: '11111111-1111-4111-8111-111111111111', createdAt: '2026-11-27T10:00:00Z', status: 'paid', totalMinor: 49900, itemCount: 2, customer: { firstName: 'Sam', lastName: 'Shopper' } }];
  render(<App />);
  const metrics = await screen.findByRole('region', { name: 'Store metrics' });
  expect(within(metrics).getByRole('link', { name: /Net payments/ })).toHaveTextContent('499,00 kr');
  expect(within(metrics).getByRole('link', { name: /Orders placed/ })).toHaveTextContent('4');
  expect(screen.getByRole('img', { name: 'Daily order volume' })).toBeVisible();
  expect(screen.getByRole('link', { name: /#11111111/ })).toHaveAttribute('href', '/admin/orders/11111111-1111-4111-8111-111111111111');
  expect(screen.getByText(/Sam Shopper/)).toHaveTextContent('2 items');
  expect(screen.getByRole('link', { name: 'Belt' })).toHaveAttribute('href', '/admin/products/product-1/edit');
  expect(screen.getByText('3 units left')).toBeVisible();
  const daily = screen.getByRole('table', { name: 'Daily order counts' });
  expect(within(daily).getByRole('rowheader', { name: '27 Nov 2026' })).toBeVisible();
  const refundInfo = screen.getByRole('button', { name: 'About refunds submitted' });
  refundInfo.focus();
  expect(refundInfo).toHaveAccessibleDescription(/figures are not profit/);
  const breakdown = screen.getByRole('region', { name: 'Orders by status' });
  expect(within(breakdown).getByText('Paid')).toBeVisible();
  expect(within(breakdown).getByText('Expired')).not.toBeVisible();
  await userEvent.click(within(breakdown).getByText('Show all statuses'));
  expect(within(breakdown).getByText('Expired')).toBeVisible();
});

test('dashboard period lives in the URL and refresh repeats the current query', async () => {
  render(<App />);
  await screen.findByRole('region', { name: 'Store metrics' });
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Dashboard period' }), '7');
  await waitFor(() => expect(calls.at(-1)).toBe('/api/admin/dashboard?days=7'));
  expect(window.location.search).toBe('?days=7');
  const count = calls.filter((url) => url.includes('/dashboard')).length;
  await userEvent.click(screen.getByRole('button', { name: 'Refresh dashboard' }));
  await waitFor(() => expect(calls.filter((url) => url.includes('/dashboard')).length).toBe(count + 1));
});

test('net payments subtract period refunds and stock alerts include both groups', async () => {
  data.orders.customers = 1;
  data.payments.successfulPaymentsMinor = 127400;
  data.orders.refundsSubmittedMinor = 39900;
  data.products.outOfStock = 6; data.products.lowStock = 2;
  data.products.stockAlerts = [
    ...Array.from({ length: 5 }, (_, index) => ({ productId: `out-${index}`, name: `Out ${index}`, sku: `OUT-${index}`, quantity: 0 })),
    { productId: 'low-1', name: 'Low one', sku: 'LOW-1', quantity: 1 },
    { productId: 'low-2', name: 'Low two', sku: 'LOW-2', quantity: 2 },
  ];
  render(<App />);
  const metrics = await screen.findByRole('region', { name: 'Store metrics' });
  expect(within(metrics).getByRole('link', { name: /Orders placed/ })).toHaveTextContent('1 customer placed orders');
  const net = within(metrics).getByRole('link', { name: /Net payments/ });
  expect(within(net).getByText('875,00 kr')).toBeVisible();
  expect(net).toHaveTextContent('Gross 1 274,00 kr · Refunded 399,00 kr');
  expect(within(metrics).getByRole('link', { name: /Stock alerts/ })).toHaveTextContent('8');
  expect(within(screen.getByRole('region', { name: 'Low stock' })).getByText('1 unit left')).toBeVisible();
  expect(screen.getByRole('link', { name: /Edit Low one/ })).toHaveAttribute('href', '/admin/products/low-1/edit');
  expect(screen.getByRole('link', { name: /\+1 more/ })).toHaveAttribute('href', '/admin/products');
});

test('failed dashboard can retry and never presents errors as zero metrics', async () => {
  fail = true; render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Dashboard unavailable.');
  expect(screen.queryByRole('region', { name: 'Store metrics' })).not.toBeInTheDocument();
  fail = false; await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('region', { name: 'Store metrics' })).toBeVisible();
});

test('customer accounts never fetch dashboard information', async () => {
  role = 'customer'; render(<App />);
  expect(await screen.findByRole('heading', { name: 'Admin access required' })).toBeVisible();
  expect(calls.some((url) => url.includes('/api/admin/'))).toBe(false);
});

test('one click opens the real dashboard as the sandbox administrator', async () => {
  window.history.replaceState({}, '', '/admin-demo');
  const normalFetch = globalThis.fetch;
  const submit = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url === '/api/auth/demo' && options.method === 'GET') return response({ enabled: true });
    if (url === '/api/auth/csrf') return response({ csrfToken: 'demo-csrf' });
    if (url === '/api/auth/demo' && options.method === 'POST') {
      submit(JSON.parse(options.body), options.headers['X-CSRF-Token']);
      return response({ user: { id: 'staff', firstName: 'Sandbox', role: 'admin' } });
    }
    return normalFetch(url, options);
  }));
  render(<App />);

  await userEvent.click(await screen.findByRole('button', { name: 'Continue as admin' }));
  expect(await screen.findByRole('region', { name: 'Store metrics' })).toBeVisible();
  expect(window.location.pathname).toBe('/admin');
  expect(submit).toHaveBeenCalledExactlyOnceWith({ role: 'admin' }, 'demo-csrf');
  expect(screen.getByRole('link', { name: /Create product/ })).toHaveAttribute('href', '/admin/products/new');
});
