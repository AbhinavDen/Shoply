import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useChangePassword } from '../hooks/useAuth';
import { Input } from '../../../components/ui/Input';
import { Button } from '../../../components/ui/Button';

export function ChangePasswordForm({ onCancel, onSuccess }) {
  const id = useId();
  const busy = useRef(false);
  const [visible, setVisible] = useState(false);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const mutation = useChangePassword();
  const fields = [
    { name: 'currentPassword', label: 'Current password', autoComplete: 'current-password' },
    { name: 'newPassword', label: 'New password', autoComplete: 'new-password', minLength: 15 },
    { name: 'confirmPassword', label: 'Confirm new password', autoComplete: 'new-password', minLength: 15 },
  ];

  async function submit(event) {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const { currentPassword, newPassword, confirmPassword } = Object.fromEntries(new FormData(form));
    const nextErrors = {};
    if (!currentPassword) nextErrors.currentPassword = 'Enter your current password.';
    if (newPassword.length < 15 || newPassword.length > 128) nextErrors.newPassword = 'Use 15–128 characters.';
    if (currentPassword === newPassword) nextErrors.newPassword = 'Choose a password different from your current password.';
    if (newPassword !== confirmPassword) nextErrors.confirmPassword = 'The passwords do not match.';
    setErrors(nextErrors);
    setError('');
    if (Object.keys(nextErrors).length) return;
    busy.current = true;
    try {
      await mutation.mutateAsync({ currentPassword, newPassword });
      form.reset();
      onSuccess();
    } catch (error) {
      setErrors(error.status === 400 ? error.fields || {} : {});
      setError(error.status === 429 ? 'Too many attempts. Wait a few minutes before trying again.'
        : error.status === 400 ? 'Check your password details and try again.'
          : error.status === 401 ? 'Your session has expired. Please sign in again.'
            : 'We could not confirm the password change. Try signing in with your new password before retrying.');
    } finally {
      busy.current = false;
      mutation.reset();
    }
  }

  return <form className="security-password-form" onSubmit={submit} aria-label="Change password" aria-busy={mutation.isPending}>
    <p className="security-form-intro">Enter your current password, then choose a new one. Other devices will be signed out when you save.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="fields">
      {fields.map(({ name, label, ...props }) => <div className="field" key={name}>
        <Input {...props} name={name} id={`${id}-${name}`} label={label}
          type={visible ? 'text' : 'password'} required maxLength={128} disabled={mutation.isPending}
          autoFocus={name === 'currentPassword'} aria-invalid={!!errors[name]}
          aria-describedby={errors[name] ? `${id}-${name}-error` : name === 'newPassword' ? `${id}-hint` : undefined} />
        {errors[name] && <span id={`${id}-${name}-error`} className="field-error">{errors[name]}</span>}
        {name === 'newPassword' && <span id={`${id}-hint`} className="field-hint">15–128 characters. A longer passphrase works well.</span>}
      </div>)}
    </div>
    <div className="security-form-options">
      <label className="show-password"><input type="checkbox" checked={visible} disabled={mutation.isPending}
        onChange={(event) => setVisible(event.target.checked)} />Show passwords</label>
      <Link to="/forgot-password">Forgot your password?</Link>
    </div>
    <div className="security-form-actions">
      <Button type="submit" variant="primary" loading={mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Save password'}</Button>
      <Button disabled={mutation.isPending} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}
