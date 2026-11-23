import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEmailVerification } from '../hooks/useAuth';
import { Button } from '../../../components/ui/Button';

export function EmailVerification({ token }) {
  const mutation = useEmailVerification('verify');
  const busy = useRef(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const valid = /^[a-f0-9]{64}$/.test(token);
  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      await mutation.mutateAsync({ token });
      setComplete(true);
    } catch (failure) {
      setError(failure.status === 400 ? 'This link is invalid, expired or already used. Request a new one from your profile.'
        : failure.status === 409 ? 'This email address is already in use. Cancel the pending change in your profile and choose another.'
          : failure.status === 429 ? 'Too many attempts. Please wait before trying again.'
            : 'We could not confirm verification. Please try again or check the email status in your profile.');
    } finally { busy.current = false; mutation.reset(); }
  }
  if (complete) return <div className="recovery-result">
    <p role="status">Your email is verified. If you changed your email address, sign in again using the new address.</p>
    <Link className="button primary" to="/account/profile">Go to my account</Link>
    <Link to="/login">Sign in</Link>
  </div>;
  return <div className="recovery-result">
    {!valid ? <p role="alert">This verification link is missing or invalid.</p> : <>
      <p>Confirm this email address for your Shoply account. Verification links expire after 24 hours.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button variant="primary" loading={mutation.isPending} onClick={confirm}>{mutation.isPending ? 'Verifying…' : 'Verify email'}</Button>
    </>}
    <Link to="/account/profile">Request a new link from my profile</Link>
  </div>;
}
