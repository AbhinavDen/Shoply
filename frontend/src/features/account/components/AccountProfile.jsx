import { useState } from 'react';
import { useAuth, useLogout, useEmailVerification } from '../../auth';
import { ProfileField } from './ProfileField';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { Modal } from '../../../components/ui/Modal';

export function AccountProfile() {
  const { data: user } = useAuth();
  const logout = useLogout();
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const [verificationError, setVerificationError] = useState('');
  const resend = useEmailVerification('resend');
  const cancel = useEmailVerification('cancel');
  const verificationPending = resend.isPending || cancel.isPending;
  if (!user) return null;
  async function verificationAction(action) {
    if (verificationPending) return;
    setNotice(''); setVerificationError('');
    try {
      const result = await action.mutateAsync();
      setNotice(action === cancel ? 'Email change cancelled. Your login email is unchanged.' : result.message);
    } catch (error) {
      setVerificationError(error.status === 429 ? 'Please wait before requesting another verification email.'
        : error.status === 401 ? 'Please sign in again to continue.' : error.message);
    } finally { action.reset(); }
  }
  const closeDialog = () => { if (!logout.isPending) setDialog(null); };
  return <>
    <section className="account-panel profile-panel" aria-labelledby="profile-title">
      <header className="profile-heading">
        <h1 id="profile-title">Profile</h1>
        <p className="account-intro">Manage your contact details and account security.</p>
      </header>
      <div className="profile-contacts">
        <ProfileField name="email" label="Email" value={user.email} verified={user.emailVerified}
          onVerify={user.pendingEmail ? undefined : () => verificationAction(resend)} verifyPending={verificationPending} />
        {user.pendingEmail && <div className="profile-pending-email" role="region" aria-label="Pending email change">
          <div className="profile-section-title"><Icon name="mail" /><h2>Verify your new email</h2></div>
          <p><strong>{user.pendingEmail}</strong></p>
          <p>Your login email remains {user.email} until you verify the new address. After verification, sign in again with the new address.</p>
          <div className="account-actions">
            <Button loading={resend.isPending} disabled={cancel.isPending} onClick={() => verificationAction(resend)}>Resend verification</Button>
            <Button disabled={verificationPending} onClick={() => verificationAction(cancel)}>Cancel email change</Button>
          </div>
        </div>}
        <p className="profile-save-notice" role="status">{notice}</p>
        {verificationError && <p className="form-error" role="alert">{verificationError}</p>}
        <ProfileField name="phoneNumber" label="Phone number" value={user.phoneNumber} />
      </div>
    </section>
    <section className="account-panel profile-sessions" aria-labelledby="sessions-title">
      <div className="profile-section-title"><Icon name="shield" /><h2 id="sessions-title">Sessions</h2></div>
      <p className="account-intro">Sign out of this device or all devices where you're logged in.</p>
      {logout.error && dialog !== 'sessions' && <p role="alert" className="form-error">{logout.error.message}</p>}
      <div className="account-actions profile-session-actions">
        <Button loading={logout.isPending} onClick={() => logout.mutate(false)}><Icon name="logout" />Sign out</Button>
        <Button className="account-danger-button" disabled={logout.isPending} onClick={() => { logout.reset(); setDialog('sessions'); }}>
          <Icon name="logout" />Sign out on all devices
        </Button>
      </div>
    </section>
    <Modal open={dialog === 'sessions'} onClose={closeDialog} label="Sign out on all devices?">
      <div className="account-dialog">
          <h2>Sign out on all devices?</h2>
          <p>This ends all your Shoply sessions, including this one. You'll need to sign in again on each device.</p>
          {logout.error && <p role="alert" className="form-error">{logout.error.message}</p>}
          <div className="account-actions">
            <Button disabled={logout.isPending} onClick={closeDialog}>Cancel</Button>
            <Button className="account-danger-button" loading={logout.isPending} onClick={() => logout.mutate(true)}>Sign out everywhere</Button>
          </div>
      </div>
    </Modal>
  </>;
}

