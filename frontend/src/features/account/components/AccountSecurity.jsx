import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChangePasswordForm, useAuth } from '../../auth';
import { Icon } from '../../../components/ui/Icon';
import { Button } from '../../../components/ui/Button';
import '../styles/security.css';

export function AccountSecurity() {
  const { data: user } = useAuth();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const trigger = useRef(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!open && returnFocus.current) {
      trigger.current?.focus();
      returnFocus.current = false;
    }
  }, [open]);

  function close(changed = false) {
    setOpen(false);
    setSaved(changed);
    returnFocus.current = true;
  }

  return <div className="security-page">
    <header className="security-heading">
      <span className="security-heading-icon"><Icon name="shield" /></span>
      <div><h1>Security</h1><p className="account-intro">Keep your account and sign-in details secure.</p></div>
    </header>
    <div className="security-notice" role="status">
      {saved && <><Icon name="check" /><span>Password changed. You are still signed in. Other devices have been signed out.</span></>}
    </div>
    <section className="security-password" aria-labelledby="security-password-title">
      <div className="security-password-summary">
        <span className="security-password-icon"><Icon name="lock" /></span>
        <div><h2 id="security-password-title">Password</h2><p>Choose a strong, unique password for your Shoply account.</p></div>
        <Button ref={trigger} aria-expanded={open} aria-controls="change-password-panel"
          hidden={open} onClick={() => { setSaved(false); setOpen(true); }}>Change password</Button>
      </div>
      {open && <div id="change-password-panel" className="security-password-panel">
        <ChangePasswordForm key={user?.id} onCancel={() => close()} onSuccess={() => close(true)} />
      </div>}
    </section>
    <div className="security-tip"><Icon name="info" /><p>Cannot remember your current password? <Link to="/forgot-password">Reset it by email</Link> to recover access.</p></div>
  </div>;
}
