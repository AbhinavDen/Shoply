import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AdminReviews } from '../src/features/reviews';

const review = { id: 'one', productId: 'cup', productName: 'Everyday cup', author: 'Alex S.', rating: 5, title: 'Good cup', body: 'Comfortable to hold. easy to clean.', hidden: false, moderationReason: '', createdAt: '2026-12-03T12:00:00Z' };
let items, client, writes, reads, total, failure;
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
beforeEach(() => {
  items = [{ ...review }, { ...review, id: 'two', productId: 'lamp', productName: 'Reading lamp', author: 'Sam T.', rating: 1, hidden: true, moderationReason: 'Personal information' }];
  total = null; failure = false; writes = []; reads = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    reads.push(url);
    if (url === '/api/auth/me') return response({ user: { id: 'admin', role: 'admin' } });
    if (url === '/api/auth/csrf') return response({ csrfToken: 'csrf' });
    if (options.method === 'PATCH') {
      expect(options.headers['X-CSRF-Token']).toBe('csrf');
      const input = JSON.parse(options.body);
      writes.push({ url, input });
      if (failure) return response({ message: 'Try again later.' }, 503);
      items = items.map((item) => url.endsWith(`/${item.id}`) ? { ...item, hidden: input.hidden, moderationReason: input.reason } : item);
      return response({ productId: 'cup' });
    }
    if (url.startsWith('/api/admin/reviews?')) {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page'));
      return response({ items, pagination: { page, limit: 10, total: total ?? items.length, totalPages: Math.ceil((total ?? items.length) / 10) } });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => { client.clear(); vi.unstubAllGlobals(); });
function Location() { const location = useLocation(); return <output aria-label="Current URL">{location.pathname}{location.search}</output>; }
function show(entry = '/admin/reviews', product) {
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><AdminReviews product={product} /><Location /></MemoryRouter></QueryClientProvider>);
}

test('compact inbox shows accessible ratings, identities, status and catalog links', async () => {
  show();
  expect(await screen.findByText('2 reviews · 1 hidden · 5.0 average')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Everyday cup' })).toHaveAttribute('href', '/admin/products/cup/edit');
  expect(screen.getByRole('img', { name: 'Rated 5 out of 5' })).toBeVisible();
  expect(screen.getAllByText('3 Dec 2026')).toHaveLength(2);
  expect(screen.getByText('Visible', { selector: 'span' })).toBeVisible();
  expect(screen.getByText('Hidden', { selector: 'span' })).toBeVisible();
  expect(screen.getAllByText('Verified purchase')).toHaveLength(2);
  const body = screen.getAllByText(review.body)[0];
  expect(body).toHaveClass('is-clamped');
  await userEvent.click(screen.getAllByRole('button', { name: 'Show more' })[0]);
  expect(body).not.toHaveClass('is-clamped');
});

test('URL filters combine search, product, rating and status, and Clear resets them', async () => {
  show('/admin/reviews?product=cup&rating=5&status=visible');
  await screen.findByRole('link', { name: 'Everyday cup' });
  expect(screen.queryByRole('link', { name: 'Reading lamp' })).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'Sam');
  expect(screen.getByText('No reviews match your filters')).toBeVisible();
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('q=Sam');
  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('link', { name: 'Reading lamp' })).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

test('Hide confirms with a required reason, cancel restores focus, and Undo works after a row is filtered out', async () => {
  show('/admin/reviews?status=visible');
  const trigger = await screen.findByRole('button', { name: 'Hide' });
  await userEvent.click(trigger);
  let dialog = screen.getByRole('dialog', { name: 'Hide this review?' });
  expect(within(dialog).getByText('It will no longer appear publicly or count toward the product rating.')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Hide' })).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(trigger).toHaveFocus(); expect(writes).toHaveLength(0);
  await userEvent.click(trigger);
  dialog = screen.getByRole('dialog', { name: 'Hide this review?' });
  await userEvent.type(within(dialog).getByLabelText('Reason'), 'Personal information');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
  expect(await screen.findByText('Review hidden.')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Everyday cup' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(await screen.findByRole('link', { name: 'Everyday cup' })).toBeVisible();
  expect(writes.map((write) => write.input)).toEqual([{ hidden: true, reason: 'Personal information' }, { hidden: false, reason: 'Undo moderation' }]);
});

test('Unhide and Undo preserve the original hidden state and reason', async () => {
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Unhide' }));
  const dialog = screen.getByRole('dialog', { name: 'Unhide this review?' });
  await userEvent.type(within(dialog).getByLabelText('Reason'), 'Reviewed and approved');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Unhide' }));
  expect(await screen.findByText('Review unhidden.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].input).toEqual({ hidden: true, reason: 'Personal information' });
});

test('failed moderation keeps the reason and supports retry', async () => {
  show(); failure = true;
  await userEvent.click(await screen.findByRole('button', { name: 'Hide' }));
  const dialog = screen.getByRole('dialog', { name: 'Hide this review?' });
  await userEvent.type(within(dialog).getByLabelText('Reason'), 'Needs review');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Try again later.');
  expect(within(dialog).getByLabelText('Reason')).toHaveValue('Needs review');
  failure = false;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
  expect(await screen.findByText('Review hidden.')).toBeVisible();
});

test('product integration reuses rows, excludes hidden ratings and links back with the product preset', async () => {
  items[1].productId = 'cup'; items[1].productName = 'Everyday cup';
  show('/admin/products/cup/edit', { id: 'cup', name: 'Everyday cup', images: [{ url: '/cup.webp' }] });
  expect(await screen.findByText('2 reviews · 1 hidden · 5.0 average')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View all in Reviews' })).toHaveAttribute('href', '/admin/reviews?product=cup');
  expect(screen.getByRole('meter', { name: '1 stars: 0 reviews' })).toHaveAttribute('value', '0');
  expect(screen.getByRole('meter', { name: '5 stars: 1 review' })).toHaveAttribute('value', '1');
  expect(screen.getByRole('button', { name: 'Hide' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Unhide' })).toBeVisible();
  expect(document.querySelectorAll('.admin-review-thumbnail')).toHaveLength(2);
});

test('pagination scope is explicit, server rating sort works and Oldest is unavailable for partial data', async () => {
  total = 22;
  show('/admin/reviews?product=cup');
  expect(await screen.findByText(/1 review · 0 hidden · 5.0 average on this page/)).toBeVisible();
  expect(screen.getByText(/Filters, product choices and summaries apply/)).toHaveTextContent('22 reviews across the store');
  expect(screen.queryByRole('option', { name: 'Oldest' })).not.toBeInTheDocument();
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'lowest');
  await waitFor(() => expect(reads).toContain('/api/admin/reviews?page=1&sort=lowest'));
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(reads).toContain('/api/admin/reviews?page=2&sort=lowest'));
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('product=cup');
});

test('a truly empty inbox has a factual empty state', async () => {
  items = []; show();
  expect(await screen.findByRole('heading', { name: 'No reviews yet' })).toBeVisible();
  expect(screen.queryByText('No reviews match your filters')).not.toBeInTheDocument();
});

test('product totals use the existing summary while partial breakdown and hidden counts stay scoped', async () => {
  total = 22;
  show('/admin/products/cup/edit', { id: 'cup', name: 'Everyday cup', reviewSummary: { count: 12, average: 4.6 } });
  expect(await screen.findByText('12 visible reviews · 4.6 average · 0 hidden on this page')).toBeVisible();
  expect(screen.getByRole('list', { name: 'Ratings on this page' })).toBeVisible();
  expect(screen.getByRole('img', { name: 'Rated 4.6 out of 5' })).toBeVisible();
});

test('a product with only hidden reviews still shows a zero visible rating breakdown', async () => {
  items = [{ ...review, hidden: true }];
  show('/admin/products/cup/edit', { id: 'cup', name: 'Everyday cup', reviewSummary: { count: 0, average: null } });
  expect(await screen.findByText('0 visible reviews · No visible ratings · 1 hidden')).toBeVisible();
  expect(screen.getByRole('meter', { name: '5 stars: 0 reviews' })).toHaveAttribute('value', '0');
});
