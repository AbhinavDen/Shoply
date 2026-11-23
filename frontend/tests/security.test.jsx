import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

const account = { id: 'security-user', firstName: 'Ada', lastName: 'Test', email: 'ada@example.com', phoneNumber: '+46701234567', role: 'customer' };
const oldPassword = 'old secure testing passphrase';
const newPassword = 'new secure testing passphrase';
let user;
let calls;
let failure;
let pending;

beforeEach(() => {
  user = account;
  calls = [];
  failure = null;
  pending = null;
  window.history.replaceState({}, '', '/account/security');
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/auth/me') return Response.json(user ? { user } : { message: 'Sign in' }, { status: user ? 200 : 401 });
    if (url === '/api/auth/csrf') return Response.json({ csrfToken: 'test-csrf' });
    if (url === '/api/categories') return Response.json({ items: [] });
    if (url === '/api/cart') return Response.json({ items: [], itemCount: 0 });
    if (url === '/api/auth/change-password') {
      if (pending) await pending;
      if (failure) {
        if (failure.status === 401) user = null;
        return Response.json(failure.body, { status: failure.status });
      }
      return Response.json({ user, message: 'Password changed. Other devices have been signed out.' });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());
const submissions = () => calls.filter(({ url }) => url === '/api/auth/change-password');

async function openForm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Change password' }));
  return screen.getByRole('form', { name: 'Change password' });
}
async function fill(confirm = newPassword) {
  await userEvent.type(screen.getByLabelText('Current password', { exact: true }), oldPassword);
  await userEvent.type(screen.getByLabelText('New password', { exact: true }), newPassword);
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
}

test('Security is a protected account tab with breadcrumbs and email recovery', async () => {
  window.history.replaceState({}, '', '/account/profile');
  render(<App />);
  const nav = await screen.findByRole('navigation', { name: 'Account navigation' });
  await userEvent.click(within(nav).getByRole('link', { name: 'Security' }));
  expect(await screen.findByRole('heading', { name: 'Security', exact: true })).toBeVisible();
  expect(window.location.pathname).toBe('/account/security');
  expect(within(nav).getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Security');
  expect(screen.getByRole('link', { name: 'Reset it by email' })).toHaveAttribute('href', '/forgot-password');
});

test('Cancel discards passwords and restores keyboard focus to Change password', async () => {
  render(<App />);
  await openForm();
  expect(screen.getByLabelText('Current password', { exact: true })).toHaveFocus();
  await fill();
  expect(screen.getByLabelText('Current password', { exact: true })).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Show passwords' }));
  expect(screen.getByLabelText('New password', { exact: true })).toHaveAttribute('type', 'text');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Change password' })).toHaveFocus());
  expect(submissions()).toHaveLength(0);
  await openForm();
  expect(screen.getByLabelText('Current password', { exact: true })).toHaveValue('');
});

test('one request includes only currentPassword and newPassword, with CSRF and cookies', async () => {
  render(<App />);
  await openForm();
  await fill();
  expect(submissions()).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByText(/Password changed. You are still signed in/)).toBeVisible();
  expect(window.location.pathname).toBe('/account/security');
  expect(submissions()).toHaveLength(1);
  expect(submissions()[0].options).toMatchObject({ method: 'POST', credentials: 'include', headers: {
    'X-CSRF-Token': 'test-csrf', 'Content-Type': 'application/json',
  } });
  expect(JSON.parse(submissions()[0].options.body)).toEqual({ currentPassword: oldPassword, newPassword });
  expect(screen.queryByRole('form', { name: 'Change password' })).not.toBeInTheDocument();
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

test('confirmation mismatch and reusing the current password are rejected locally', async () => {
  render(<App />);
  await openForm();
  await fill('a different long passphrase');
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(screen.getByText('The passwords do not match.')).toBeVisible();
  expect(submissions()).toHaveLength(0);
  for (const label of ['New password', 'Confirm new password']) {
    await userEvent.clear(screen.getByLabelText(label, { exact: true }));
    await userEvent.type(screen.getByLabelText(label, { exact: true }), oldPassword);
  }
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(screen.getByText('Choose a password different from your current password.')).toBeVisible();
  expect(submissions()).toHaveLength(0);
});

test('wrong current password shows an accessible field error and allows retry', async () => {
  failure = { status: 400, body: { message: 'Your current password is incorrect.', fields: { currentPassword: 'Your current password is incorrect.' } } };
  render(<App />);
  await openForm();
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Check your password details');
  expect(screen.getByLabelText('Current password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByLabelText('Current password', { exact: true })).toHaveAccessibleDescription('Your current password is incorrect.');
  failure = null;
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByText(/Password changed. You are still signed in/)).toBeVisible();
});

test('pending save disables fields, cancel and duplicate submissions', async () => {
  let finish;
  pending = new Promise((resolve) => { finish = resolve; });
  render(<App />);
  const form = await openForm();
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByLabelText('Current password', { exact: true })).toBeDisabled();
  fireEvent.submit(form);
  expect(submissions()).toHaveLength(1);
  finish();
  expect(await screen.findByText(/Password changed. You are still signed in/)).toBeVisible();
});

test.each([429, 500])('failure %i shows feedback without claiming success', async (status) => {
  failure = { status, body: { message: 'Request failed' } };
  render(<App />);
  await openForm();
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(status === 429 ? 'Too many attempts' : 'could not confirm');
  expect(screen.queryByText(/Password changed. You are still signed in/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save password' })).toBeEnabled();
});

test('expired session clears the auth cache and returns to login', async () => {
  failure = { status: 401, body: { message: 'Please sign in again' } };
  render(<App />);
  await openForm();
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(await screen.findByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(window.location.pathname).toBe('/login');
  expect(window.location.search).toContain('next=%2Faccount%2Fsecurity');
});
