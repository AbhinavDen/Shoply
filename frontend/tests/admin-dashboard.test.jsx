import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';
import { dashboardFixture } from './fixtures/dashboard';

let data, fail, calls, role;
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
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
  data.orders.recent = [{ id: '11111111-1111-4111-8111-111111111111', createdAt: '2026-11-27T10:00:00Z', status: 'paid', totalMinor: 49900, customer: { firstName: 'Sam', lastName: 'Shopper' } }];
  render(<App />);
  const metrics = await screen.findByRole('region', { name: 'Store metrics' });
  expect(within(metrics).getByRole('link', { name: /Successful payments/ })).toHaveTextContent('499,00 kr');
  expect(within(metrics).getByRole('link', { name: /Orders placed/ })).toHaveTextContent('4');
  expect(screen.getByRole('img', { name: 'Daily order volume' })).toBeVisible();
  expect(screen.getByRole('link', { name: '#11111111' })).toHaveAttribute('href', '/admin/orders/11111111-1111-4111-8111-111111111111');
  expect(screen.getByRole('link', { name: 'Belt' })).toHaveAttribute('href', '/admin/products/product-1/edit');
  expect(screen.getByText('3 left')).toBeVisible();
  await userEvent.click(screen.getByText('View daily counts'));
  const daily = screen.getByRole('table', { name: 'Daily order counts' });
  expect(within(daily).getByRole('rowheader', { name: '2026-11-27' })).toBeVisible();
  expect(screen.getByText(/figures are not profit/)).toBeVisible();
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
