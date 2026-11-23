import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePasswordRecovery } from '../hooks/useAuth';
import '../styles/recovery.css';

function failureMessage(error, reset) {
  if (error.status === 429) return 'Too many attempts. Please wait before trying again.';
  if (reset && [400, 410].includes(error.status) && !error.fields?.password) {
    return 'This reset link is invalid or has expired. Please request a new one.';
  }
  if (error.status === 400 && error.fields?.email) return 'Enter a valid email address.';
  if (error.status === 400 && error.fields?.password) return 'Use a password between 15 and 128 characters.';
  return reset ? 'Your password reset could not be confirmed. Try again or request a new link.'
    : 'We could not request a reset email. Please try again later.';
}

export function PasswordRecoveryForm({ mode, token }) {
  const reset = mode === 'reset';
  const id = useId();
  const busy = useRef(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const mutation = usePasswordRecovery(reset);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setError('');
    if (reset && (values.password.length < 15 || values.password.length > 128)) {
      setError('Use a password between 15 and 128 characters.');
      return;
    }
    if (reset && values.password !== values.confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    busy.current = true;
    try {
      await mutation.mutateAsync(reset
        ? { token, password: values.password }
        : { email: values.email.trim().toLowerCase() });
      form.reset();
      setComplete(true);
    } catch (error) {
      setError(failureMessage(error, reset));
    } finally {
      busy.current = false;
      // Discard mutation variables containing the password and reset token.
      mutation.reset();
    }
  }

  if (reset && (!token || token.length > 512)) {
    return (
      <div className="recovery-result">
        <p role="alert">This reset link is missing or invalid. Please request a new one.</p>
        <Link to="/forgot-password" className="button primary">Request a new link</Link>
      </div>
    );
  }

  if (complete) {
    return (
      <div className="recovery-result">
        <p role="status">{reset ? 'Your password has been reset. Sign in with your new password.'
          : 'If an account exists for this email, we will send a password reset link. Check your inbox and spam folder.'}</p>
        <Link to="/login" className="button primary">Back to sign in</Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="auth-form recovery-form" aria-busy={mutation.isPending}>
      {error && <p className="form-error" role="alert" id={`${id}-error`}>{error}</p>}
      <div className="fields">
        {reset ? <>
          <div className="field">
            <label htmlFor={`${id}-password`}>New password</label>
            <input id={`${id}-password`} name="password" type={visible ? 'text' : 'password'}
              autoComplete="new-password" minLength={15} maxLength={128} required
              disabled={mutation.isPending} aria-describedby={`${id}-hint`} />
            <span id={`${id}-hint`} className="field-hint">15–128 characters. A longer passphrase works well.</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-confirm`}>Confirm new password</label>
            <input id={`${id}-confirm`} name="confirmPassword" type={visible ? 'text' : 'password'}
              autoComplete="new-password" minLength={15} maxLength={128} required disabled={mutation.isPending} />
          </div>
        </> : <div className="field">
          <label htmlFor={`${id}-email`}>Email address</label>
          <input id={`${id}-email`} name="email" type="email" autoComplete="email"
            placeholder="you@example.com" maxLength={254} required disabled={mutation.isPending} />
        </div>}
      </div>
      {reset && <label className="show-password">
        <input type="checkbox" checked={visible} disabled={mutation.isPending}
          onChange={(event) => setVisible(event.target.checked)} /> Show passwords
      </label>}
      <button type="submit" className="button primary w-full" disabled={mutation.isPending}>
        {mutation.isPending ? 'Please wait…' : reset ? 'Reset password' : 'Send reset link'}
      </button>
      {reset && <p className="auth-switch"><Link to="/forgot-password">Request a new reset link</Link></p>}
    </form>
  );
}
