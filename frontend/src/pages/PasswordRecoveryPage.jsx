import { Link, useSearchParams } from 'react-router-dom';
import { PasswordRecoveryForm } from '../features/auth';

export default function PasswordRecoveryPage({ mode }) {
  const [params] = useSearchParams();
  const reset = mode === 'reset';
  const token = params.get('token') || '';

  return (
    <main className="auth-layout">
      <meta name="referrer" content="no-referrer" />
      <section className="auth-story" aria-label="Account recovery">
        <h1>Get back to Shoply</h1>
        <p>Reset your password to access your account again.</p>
        <div className="story-footer"><span>Sweden / SEK</span></div>
      </section>
      <section className="auth-panel" aria-labelledby="recovery-heading">
        <Link to="/login" className="back-link">Back to sign in</Link>
        <div className="auth-panel-content">
          <h2 id="recovery-heading">{reset ? 'Choose a new password' : 'Forgot password?'}</h2>
          <p className="form-intro">
            {reset ? 'Use a long passphrase you do not use for another account.'
              : 'Enter your account email and we will send you a password reset link.'}
          </p>
          <PasswordRecoveryForm key={`${mode}-${token}`} mode={mode} token={token} />
        </div>
      </section>
    </main>
  );
}
