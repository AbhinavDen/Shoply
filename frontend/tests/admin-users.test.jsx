import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

const id = '11111111-1111-4111-8111-111111111111';
let user, calls, fail, mutationFailure;
let empty, holdList;
const response = (body, status = 200) => status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status });
beforeEach(() => {
  user = { id, firstName: 'Alex', lastName: 'Shopper', email: 'alex@example.com', phoneNumber: '+46701234567', role: 'customer',
    createdAt: '2026-11-23T12:00:00Z', updatedAt: '2026-11-23T12:00:00Z', emailVerifiedAt: null, pendingEmail: null,
    activeSessions: 2, orderCount: 0, hasPaymentProfile: false, hasShipmentHistory: false, addresses: [], orders: [] };
  calls = []; fail = false; mutationFailure = false;
  empty = false; holdList = false;
  window.history.replaceState({}, '', '/admin/users');
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/auth/me') return response({ user: { id: 'staff', firstName: 'Staff', role: 'admin' } });
    if (url === '/api/auth/csrf') return response({ csrfToken: 'users-csrf' });
    if (url.startsWith('/api/admin/users?')) {
      if (holdList) return new Promise(() => {});
      return fail ? response({ message: 'Users unavailable.' }, 503) : response({ users: empty ? [] : [user], pagination: { page: 1, limit: 20, total: empty ? 0 : 1, totalPages: empty ? 0 : 1 } });
    }
    if (options.method && options.method !== 'GET') {
      expect(options.headers['X-CSRF-Token']).toBe('users-csrf');
      if (mutationFailure) return response({ message: 'The role has changed. Reload the user before trying again.' }, 409);
      const body = JSON.parse(options.body);
      if (options.method === 'DELETE') return response(null, 204);
      if (url.endsWith('/role')) { user = { ...user, role: body.role, activeSessions: 0 }; }
      else if (url.endsWith('/revoke-sessions')) { user = { ...user, activeSessions: 0 }; return response(null, 204); }
      else user = { ...user, ...body, updatedAt: '2026-11-30T12:00:00Z' };
      return response({ user });
    }
    if (url === `/api/admin/users/${id}`) return response({ user });
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

test('users navigation, search and detail page work', async () => {
  const interaction = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole('table')).toHaveTextContent('alex@example.com');
  expect(screen.getAllByRole('link', { name: 'Users' })[0]).toHaveAttribute('aria-current', 'page');
  await interaction.type(screen.getByRole('searchbox'), 'Alex');
  await interaction.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(window.location.search).toContain('q=Alex'));
  await interaction.click(screen.getByRole('link', { name: 'View Alex Shopper' }));
  expect(await screen.findByRole('heading', { name: 'Account', exact: true })).toBeInTheDocument();
  expect(screen.getByText('No saved addresses')).toBeInTheDocument();
});

test('role changes require confirmation and profile edits persist', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  const interaction = userEvent.setup(); render(<App />);
  await interaction.click(await screen.findByRole('button', { name: 'Make admin' }));
  expect(calls.filter(({ url, options }) => url.endsWith('/role') && options.method === 'PATCH')).toHaveLength(0);
  await interaction.click(screen.getByRole('button', { name: 'Confirm role change' }));
  expect(await screen.findByRole('button', { name: 'Make customer' })).toBeInTheDocument();
  await interaction.clear(screen.getByLabelText('First name'));
  await interaction.type(screen.getByLabelText('First name'), 'Updated');
  await interaction.click(screen.getByRole('button', { name: 'Save contact details' }));
  expect(await screen.findByRole('heading', { name: 'Updated Shopper' })).toBeInTheDocument();
});

test('deletion requires exact email and returns to user list', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  const interaction = userEvent.setup(); render(<App />);
  await interaction.click(await screen.findByRole('button', { name: 'Delete account' }));
  expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeDisabled();
  await interaction.type(screen.getByLabelText('Type alex@example.com to confirm'), 'alex@example.com');
  await interaction.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  await waitFor(() => expect(window.location.pathname).toBe('/admin/users'));
  expect(calls.find(({ options }) => options.method === 'DELETE').options.body).toBe(JSON.stringify({ confirmEmail: user.email }));
});

test('linked accounts cannot be deleted', async () => {
  user.orderCount = 1;
  window.history.replaceState({}, '', `/admin/users/${id}`);
  render(<App />);
  expect(await screen.findByRole('button', { name: 'Delete account' })).toBeDisabled();
});

test('role conflicts remain visible and do not claim success', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  mutationFailure = true;
  const interaction = userEvent.setup(); render(<App />);
  await interaction.click(await screen.findByRole('button', { name: 'Make admin' }));
  await interaction.click(screen.getByRole('button', { name: 'Confirm role change' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The role has changed.');
  expect(screen.getByRole('dialog', { name: 'Confirm account action' })).toBeInTheDocument();
  expect(user.role).toBe('customer');
});

test('revoking sessions requires confirmation and updates the saved count', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  const interaction = userEvent.setup(); render(<App />);
  await interaction.click(await screen.findByRole('button', { name: 'Revoke sessions' }));
  await interaction.click(screen.getByRole('button', { name: 'Confirm session revocation' }));
  expect(await screen.findByText('All current sessions revoked.')).toBeInTheDocument();
  expect(user.activeSessions).toBe(0);
});

test('list load errors offer retry', async () => {
  fail = true; render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Users unavailable.');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

test('search shortcut focuses search, typing stays local until submit, and Clear resets filters', async () => {
  const interaction = userEvent.setup(); render(<App />);
  await screen.findByRole('table');
  expect(screen.queryByRole('button', { name: 'Clear', exact: true })).not.toBeInTheDocument();
  const initialRequests = calls.filter(({ url }) => url.startsWith('/api/admin/users?')).length;
  await interaction.keyboard('/');
  expect(screen.getByRole('searchbox')).toHaveFocus();
  await interaction.type(screen.getByRole('searchbox'), 'Alex/');
  expect(screen.getByRole('searchbox')).toHaveValue('Alex/');
  expect(calls.filter(({ url }) => url.startsWith('/api/admin/users?'))).toHaveLength(initialRequests);
  await interaction.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(window.location.search).toContain('q=Alex%2F'));
  await interaction.click(screen.getByRole('button', { name: 'Clear', exact: true }));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(window.location.search).toBe('');
});

test('contact save is enabled only while fields differ from the saved values', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  const interaction = userEvent.setup(); render(<App />);
  const save = await screen.findByRole('button', { name: 'Save contact details' });
  expect(save).toBeDisabled();
  await interaction.type(screen.getByLabelText('First name'), 'a');
  expect(save).toBeEnabled();
  await interaction.type(screen.getByLabelText('First name'), '{Backspace}');
  expect(save).toBeDisabled();
});

test('shortened user ID copies the full value and reports clipboard failure', async () => {
  window.history.replaceState({}, '', `/admin/users/${id}`);
  const interaction = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  render(<App />);
  await interaction.click(await screen.findByRole('button', { name: 'Copy user ID' }));
  expect(copy).toHaveBeenCalledWith(id);
  expect(await screen.findByText('User ID copied.')).toBeInTheDocument();
  copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await interaction.click(screen.getByRole('button', { name: 'Copy user ID' }));
  expect(await screen.findByText('Could not copy. Select and copy the full ID below.')).toBeInTheDocument();
  expect(screen.getByText(id)).toBeInTheDocument();
  copy.mockRestore();
});

test('list exposes relative dates with full date tooltips and compact pagination', async () => {
  render(<App />);
  const table = await screen.findByRole('table');
  expect(table).toHaveTextContent('Customer');
  expect(table).toHaveTextContent('Unverified');
  expect(screen.getByRole('columnheader', { name: 'Joined' })).toHaveAttribute('aria-sort', 'descending');
  expect(table.querySelector('time')).toHaveAttribute('title', '23 Nov 2026, 13:00 (Stockholm time)');
  expect(screen.getByText('Showing 1–1 of 1')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
});

test('no results provides a clear filters action', async () => {
  empty = true; window.history.replaceState({}, '', '/admin/users?q=missing');
  const interaction = userEvent.setup(); render(<App />);
  expect(await screen.findByText('No users match your filters')).toBeInTheDocument();
  await interaction.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(window.location.search).toBe('');
  expect(screen.getByText('Showing 0–0 of 0')).toBeInTheDocument();
});

test('pending list renders an accessible loading skeleton', async () => {
  holdList = true; render(<App />);
  expect(await screen.findByRole('status', { name: 'Loading users' })).toBeInTheDocument();
  expect(document.querySelectorAll('.user-skeleton-row')).toHaveLength(5);
});
