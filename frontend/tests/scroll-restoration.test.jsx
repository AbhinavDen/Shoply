import { afterEach, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, useNavigate } from 'react-router-dom';
import App from '../src/app/App';

// Keep the real application router and scroll handling, without API requests.
vi.mock('../src/app/router', () => ({
  AppRoutes: function Navigation() {
    const navigate = useNavigate();
    return <>
      <Link to="/products">Catalog</Link>
      <Link to="/products/cup">Cup</Link>
      <button onClick={() => navigate(-1)}>Back</button>
    </>;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

test('product navigation starts at the top and Back restores the catalog position', async () => {
  const scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  vi.stubGlobal('scrollY', 0);
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole('link', { name: 'Catalog' }));
  vi.stubGlobal('scrollY', 1400);
  scrollTo.mockClear();
  await user.click(screen.getByRole('link', { name: 'Cup' }));
  expect(window.location.pathname).toBe('/products/cup');
  expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  vi.stubGlobal('scrollY', 0);
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(window.location.pathname).toBe('/products'));
  expect(scrollTo).toHaveBeenLastCalledWith(0, 1400);
});
