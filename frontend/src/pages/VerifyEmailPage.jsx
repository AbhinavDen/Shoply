import { Link, useSearchParams } from 'react-router-dom';
import { EmailVerification } from '../features/auth';
import '../features/auth/styles/recovery.css';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  return <main className="auth-layout">
    <meta name="referrer" content="no-referrer" />
    <section className="auth-story" aria-label="Email verification">
      <h1>One step closer</h1><p>Confirm your email to keep your account details up to date.</p>
      <div className="story-footer"><span>Sweden / SEK</span></div>
    </section>
    <section className="auth-panel" aria-labelledby="verification-heading">
      <Link to="/" className="back-link">Back to Shoply</Link>
      <div className="auth-panel-content"><h2 id="verification-heading">Verify your email</h2>
        <EmailVerification key={token} token={token} />
      </div>
    </section>
  </main>;
}
