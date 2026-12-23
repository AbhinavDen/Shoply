import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { useAuthSubmit, useDemoAvailability } from '../hooks/useAuth';

export function DemoSignIn() {
  const navigate = useNavigate();
  const availability = useDemoAvailability();
  const signIn = useAuthSubmit('demo');

  function openDemo(role) {
    signIn.mutate({ role }, {
      onSuccess: ({ user }) => navigate(user.role === 'admin' ? '/admin' : '/products', { replace: true }),
    });
  }

  return (
    <main id="content" className="auth-layout" tabIndex={-1}>
      <section className="auth-story">
        <h1>Try Shoply</h1>
        <p>Shop as a customer or run the store as an admin. Both accounts are ready to use.</p>
        <div className="story-footer"><span>Sweden / SEK</span></div>
      </section>
      <section className="auth-panel" aria-labelledby="demo-heading">
        <Link to="/" className="back-link">← Back to Shoply</Link>
        <div className="auth-panel-content">
          <h2 id="demo-heading">Choose a demo account</h2>
          <p className="form-intro">Changes are saved in a shared sandbox. Use sample information and test cards only.</p>
          {availability.isPending && <p role="status">Checking demo availability…</p>}
          {availability.isError && <p role="alert">Couldn’t load the demo. <Button variant="text" onClick={() => availability.refetch()}>Try again</Button></p>}
          {availability.data?.enabled === false && <p role="status">Demo sign-in is unavailable on this storefront.</p>}
          {availability.data?.enabled && (
            <div className="grid gap-3">
              <Button variant="primary" loading={signIn.isPending && signIn.variables?.role === 'admin'} disabled={signIn.isPending} onClick={() => openDemo('admin')}>Continue as admin</Button>
              <Button loading={signIn.isPending && signIn.variables?.role === 'customer'} disabled={signIn.isPending} onClick={() => openDemo('customer')}>Continue as customer</Button>
            </div>
          )}
          {signIn.isError && <p role="alert">{signIn.error.message}</p>}
        </div>
      </section>
    </main>
  );
}
