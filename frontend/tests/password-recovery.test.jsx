import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PasswordRecoveryPage from '../src/pages/PasswordRecoveryPage';

let calls;
let status;
let pendingResponse;
const token = 'a'.repeat(64);
const password = 'a new secure passphrase';

beforeEach(() => {
  calls = [];
  status = 200;
  pendingResponse = null;
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url === '/api/auth/csrf') return Response.json({ csrfToken: 'test-csrf' });
    calls.push({ url, options });
    if (pendingResponse) return pendingResponse;
    return Response.json({ message: 'Response from server' }, { status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

function show(path = '/forgot-password') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/forgot-password" element={<PasswordRecoveryPage mode="forgot" />} />
        <Route path="/reset-password" element={<PasswordRecoveryPage mode="reset" />} />
        <Route path="/login" element={<h1>Sign in</h1>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>);
  return client;
}

async function fillPasswords(confirm = password) {
  await userEvent.type(screen.getByLabelText('New password', { exact: true }), password);
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
}

test('forgot password sends only normalized email with credentials and CSRF, then generic confirmation', async () => {
  show();
  await userEvent.type(screen.getByLabelText('Email address'), 'User@Example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByRole('status')).toHaveTextContent('If an account exists');
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('/api/auth/forgot-password');
  expect(JSON.parse(calls[0].options.body)).toEqual({ email: 'user@example.com' });
  expect(calls[0].options).toMatchObject({ method: 'POST', credentials: 'include', headers: {
    'X-CSRF-Token': 'test-csrf', 'Content-Type': 'application/json',
  } });
  await userEvent.click(screen.getAllByRole('link', { name: 'Back to sign in' }).at(-1));
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('reset checks matching passwords, masks them and sends only token and new password', async () => {
  const client = show(`/reset-password?token=${token}`);
  client.setQueryData(['auth', 'user'], { id: 'current-user' });
  client.setQueryData(['cart'], { items: [] });
  await fillPasswords('a different long passphrase');
  expect(screen.getByLabelText('New password', { exact: true })).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Show passwords' }));
  expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('type', 'text');
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('passwords do not match');
  expect(calls).toHaveLength(0);
  await userEvent.clear(screen.getByLabelText('Confirm new password'));
  await userEvent.type(screen.getByLabelText('Confirm new password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Your password has been reset');
  expect(JSON.parse(calls[0].options.body)).toEqual({ token, password });
  expect(calls[0].url).toBe('/api/auth/reset-password');
  expect(client.getQueryData(['auth', 'user'])).toBeNull();
  expect(client.getQueryData(['cart'])).toBeUndefined();
  await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
});

test('missing reset tokens offer a fresh link without sending a request', async () => {
  show('/reset-password');
  expect(screen.getByRole('alert')).toHaveTextContent('missing or invalid');
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'Request a new link' }));
  expect(screen.getByLabelText('Email address')).toBeVisible();
  expect(calls).toHaveLength(0);
});

test('expired tokens offer recovery and do not show success', async () => {
  status = 410;
  show(`/reset-password?token=${token}`);
  await fillPasswords();
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired');
  expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute('href', '/forgot-password');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

test.each([429, 404, 503])('request failure %i remains retryable without claiming an email was sent', async (failureStatus) => {
  status = failureStatus;
  show();
  await userEvent.type(screen.getByLabelText('Email address'), 'user@example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(failureStatus === 429 ? 'Too many attempts' : 'could not request');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  status = 200;
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByRole('status')).toHaveTextContent('If an account exists');
});

test('pending submissions disable the form and prevent duplicate requests', async () => {
  let finish;
  pendingResponse = new Promise((resolve) => { finish = resolve; });
  show();
  await userEvent.type(screen.getByLabelText('Email address'), 'user@example.com');
  const button = screen.getByRole('button', { name: 'Send reset link' });
  await userEvent.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  expect(screen.getByLabelText('Email address')).toBeDisabled();
  fireEvent.submit(button.closest('form'));
  expect(calls).toHaveLength(1);
  finish(Response.json({ message: 'Accepted' }));
  expect(await screen.findByRole('status')).toHaveTextContent('If an account exists');
});
