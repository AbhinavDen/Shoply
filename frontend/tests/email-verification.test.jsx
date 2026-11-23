import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/app/App';

const token = 'a'.repeat(64);
let calls;
let status;
let user;
let pending;
beforeEach(() => {
  calls = []; status = 200; pending = null;
  user = { id: 'verified-user', firstName: 'Ada', lastName: 'Test', email: 'ada@example.com', phoneNumber: '+46701234567', emailVerified: false, pendingEmail: null, role: 'customer' };
  window.history.replaceState({}, '', `/verify-email?token=${token}`);
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/auth/me') return Response.json(user ? { user } : { message: 'Sign in' }, { status: user ? 200 : 401 });
    if (url === '/api/categories') return Response.json({ items: [] });
    if (url === '/api/cart') return Response.json({ items: [], itemCount: 0 });
    if (url === '/api/auth/csrf') return Response.json({ csrfToken: 'test-csrf' });
    if (url === '/api/auth/verify-email') {
      if (pending) await pending;
      if (status === 200 && user) user = { ...user, emailVerified: true };
      return Response.json({ message: 'Verification response' }, { status });
    }
    if (url === '/api/auth/resend-verification') return Response.json({ message: 'Verification response' }, { status });
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());
const requests = () => calls.filter(({ url }) => url === '/api/auth/verify-email');

test('opening a link does not consume it; confirmation submits only the token and refreshes profile status', async () => {
  render(<App />);
  await screen.findByRole('heading', { name: 'Verify your email' });
  expect(requests()).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Verify email' }));
  expect(await screen.findByText(/Your email is verified/)).toBeVisible();
  expect(requests()).toHaveLength(1);
  expect(JSON.parse(requests()[0].options.body)).toEqual({ token });
  expect(requests()[0].options).toMatchObject({ method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': 'test-csrf', 'Content-Type': 'application/json' } });
  await userEvent.click(screen.getByRole('link', { name: 'Go to my account' }));
  expect(await screen.findByText('Verified', { exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Verify', exact: true })).not.toBeInTheDocument();
});

test('a signed-out visitor can verify without being automatically signed in', async () => {
  user = null;
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Verify email' }));
  expect(await screen.findByText(/Your email is verified/)).toBeVisible();
  await userEvent.click(screen.getByRole('link', { name: 'Sign in', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(user).toBeNull();
});

test('missing or malformed tokens show recovery instead of a confirmation action', async () => {
  window.history.replaceState({}, '', '/verify-email?token=invalid');
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('missing or invalid');
  expect(screen.queryByRole('button', { name: 'Verify email' })).not.toBeInTheDocument();
  expect(requests()).toHaveLength(0);
});

test.each([[400, 'invalid, expired or already used'], [409, 'already in use'], [429, 'Too many attempts'], [503, 'could not confirm']])('verification error %i offers safe feedback', async (code, message) => {
  status = code;
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Verify email' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText(/Your email is verified/)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Request a new link from my profile' })).toHaveAttribute('href', '/account/profile');
});

test('confirmation disables duplicate clicks while pending', async () => {
  let finish;
  pending = new Promise((resolve) => { finish = resolve; });
  render(<App />);
  const button = await screen.findByRole('button', { name: 'Verify email' });
  await userEvent.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  await userEvent.click(button);
  expect(requests()).toHaveLength(1);
  finish();
  expect(await screen.findByText(/Your email is verified/)).toBeVisible();
});

test('resend rate limits keep the email unverified and report the wait', async () => {
  status = 429;
  window.history.replaceState({}, '', '/account/profile');
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Verify', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Please wait');
  expect(screen.getAllByText('Unverified')).toHaveLength(2);
});
