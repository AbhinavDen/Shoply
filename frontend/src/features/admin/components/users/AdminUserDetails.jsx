import { orderReference } from '../../../../utils/orderReference';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { Modal } from '../../../../components/ui/Modal';
import { useAuth } from '../../../auth';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useAdminUser, useAdminUserMutation } from '../../hooks/useAdminUsers';
import { OrderStatusBadge } from '../orders/OrderStatusBadge';
import { userName } from '../../utils/userDisplay';
import { CopyUserId, UserAvatar, UserDate, UserEmailStatus, UserEmptyState, UserRoleBadge } from './UserPresentation';
import '../orders/admin-orders.css';
import './admin-users.css';

function MutationError({ error }) {
  return <div className="user-mutation-error" role="alert"><p>{error.message}</p>{Object.entries(error.fields || {}).map(([field, message]) => <p key={field}>{message}</p>)}</div>;
}

function UserProfile({ user, onSave, pending }) {
  const [firstName, setFirstName] = useState(user.firstName);
  const [lastName, setLastName] = useState(user.lastName);
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber);
  const changed = firstName !== user.firstName || lastName !== user.lastName || phoneNumber !== user.phoneNumber;
  return <form className="admin-user-profile" onSubmit={(event) => { event.preventDefault(); onSave({ firstName, lastName, phoneNumber }); }}>
    <div className="user-section-heading"><h2>Contact details</h2></div>
    <div className="user-form-fields">
      <label>First name<input className="ui-input" required maxLength={100} value={firstName} onChange={(event) => setFirstName(event.target.value)} /></label>
      <label>Last name<input className="ui-input" required maxLength={100} value={lastName} onChange={(event) => setLastName(event.target.value)} /></label>
      <div className="user-phone-field"><label htmlFor="admin-user-phone">Phone number</label><input id="admin-user-phone" className="ui-input" type="tel" required maxLength={40} aria-describedby="admin-user-phone-hint" value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} /><small id="admin-user-phone-hint">Include + and the country code.</small></div>
    </div>
    <footer className="user-form-footer"><Button variant="primary" type="submit" loading={pending} disabled={!changed}>Save contact details</Button></footer>
  </form>;
}

function UserAddresses({ addresses }) {
  return <section className="admin-user-section"><div className="user-section-heading"><h2>Saved addresses</h2><span className="user-section-count">{addresses.length}</span></div>
    {addresses.length ? <div className="user-address-list">{addresses.map((address) => <address key={address.id} className="admin-user-address"><Icon name="pin" /><div><strong>{address.recipientName}</strong><span>{address.addressLine1}{address.addressLine2 && `, ${address.addressLine2}`}</span><span>{address.postalCode} {address.city}, {address.countryCode}</span><span className="user-muted">{address.phoneNumber}</span></div></address>)}</div>
      : <UserEmptyState compact icon="pin">No saved addresses</UserEmptyState>}
  </section>;
}

function UserOrders({ user }) {
  return <section className="admin-user-section"><div className="user-section-heading"><h2>Recent orders</h2>{user.orderCount > 0 && <Link to={`/admin/orders?q=${encodeURIComponent(user.email)}`}>View all<Icon name="chevron" /></Link>}</div>
    {user.orders.length ? <div className="user-orders-wrap"><table className="user-orders-table"><caption className="sr-only">The ten most recent orders</caption><thead><tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Total</th></tr></thead><tbody>{user.orders.map((order) => <tr key={order.id}><th scope="row"><Link to={`/admin/orders/${order.id}`}>{orderReference(order.id)}</Link></th><td><UserDate value={order.createdAt} relative /></td><td><OrderStatusBadge status={order.status} /></td><td>{formatCurrency(order.totalMinor)}</td></tr>)}</tbody></table></div>
      : <UserEmptyState compact icon="bag">No orders yet</UserEmptyState>}
  </section>;
}

export function AdminUserDetails() {
  const { userId } = useParams();
  const query = useAdminUser(userId);
  const mutation = useAdminUserMutation();
  const { data: actor } = useAuth();
  const navigate = useNavigate();
  const [action, setAction] = useState(null);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [message, setMessage] = useState('');
  const user = query.data?.user;
  async function run(kind, input) {
    setMessage('');
    try {
      await mutation.mutateAsync({ id: userId, action: kind, input });
      setAction(null); setConfirmEmail('');
      if (kind === 'delete') navigate('/admin/users', { replace: true });
      else setMessage(kind === 'revoke' ? 'All current sessions revoked.' : 'User updated.');
    } catch { /* The mutation error is rendered below and inside the dialog. */ }
  }
  function open(kind) { mutation.reset(); setMessage(''); setConfirmEmail(''); setAction(kind); }
  if (query.isPending) return <p role="status">Loading user…</p>;
  if (query.isError) return <div className="user-load-error" role="alert"><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Try again</Button><Link to="/admin/users">Back to users</Link></div>;
  const self = actor?.id === user.id;
  const linked = user.orderCount > 0 || user.hasPaymentProfile || user.hasShipmentHistory;
  const newRole = user.role === 'admin' ? 'customer' : 'admin';
  return <div className="admin-user-details">
    <nav className="user-breadcrumb" aria-label="Breadcrumb"><Link to="/admin/users">Users</Link><span aria-hidden="true">/</span><span aria-current="page">{userName(user)}</span></nav>
    <header className="user-detail-header">
      <div className="user-detail-identity"><UserAvatar user={user} large /><div><div className="user-title-line"><h1>{userName(user)}</h1><UserRoleBadge role={user.role} /><UserEmailStatus verifiedAt={user.emailVerifiedAt} /></div><p className="user-header-email">{user.email}{self && <span> · Your account</span>}</p></div></div>
      <Button disabled={self || mutation.isPending} onClick={() => open('role')} title={self ? 'You cannot change your own role.' : 'Role changes sign the user out of every current session.'}><Icon name="shield" />{newRole === 'admin' ? 'Make admin' : 'Make customer'}</Button>
    </header>
    {message && <p className="user-success-message" role="status"><Icon name="check" />{message}</p>}
    {mutation.isError && !action && <MutationError error={mutation.error} />}
    <div className="admin-user-grid">
      <div className="user-main-column">
        <section className="admin-user-section user-contact-section"><UserProfile key={`${user.id}-${user.updatedAt}`} user={user} pending={mutation.isPending} onSave={(input) => run('profile', input)} /></section>
        <UserAddresses addresses={user.addresses} />
        <UserOrders user={user} />
      </div>
      <aside className="user-side-column" aria-label="Account overview">
        <section className="admin-user-section"><div className="user-section-heading"><h2>Account</h2></div><dl className="admin-user-info">
          <div><dt>User ID</dt><dd><CopyUserId value={user.id} /></dd></div>
          <div><dt>Role</dt><dd><UserRoleBadge role={user.role} /></dd></div>
          <div><dt>Joined</dt><dd><UserDate value={user.createdAt} /></dd></div>
          <div><dt>Last updated</dt><dd><UserDate value={user.updatedAt} /></dd></div>
          <div><dt>Email verified</dt><dd><UserEmailStatus verifiedAt={user.emailVerifiedAt} /></dd></div>
          <div><dt>Pending email</dt><dd className={!user.pendingEmail ? 'user-muted' : undefined}>{user.pendingEmail || '—'}</dd></div>
        </dl></section>
        <section className="admin-user-section"><div className="user-section-heading"><h2>Activity</h2></div><dl className="user-activity-stats">
          <div><dd>{user.activeSessions}</dd><dt>Active sessions</dt></div><div><dd>{user.orderCount}</dd><dt>Orders</dt></div><div><dd className={!user.hasPaymentProfile ? 'user-muted' : undefined}>{user.hasPaymentProfile ? 'Linked' : '—'}</dd><dt>Payment profile</dt></div>
        </dl></section>
        <section className="admin-user-section user-danger-zone"><div className="user-section-heading"><h2>Danger zone</h2></div>
          <div className="user-danger-action"><div><h3>Revoke sessions</h3><p>Sign out every current session. The user can sign in again.</p></div><Button className="user-danger-button" disabled={self || mutation.isPending} onClick={() => open('revoke')}><Icon name="logout" />Revoke sessions</Button></div>
          <div className="user-danger-action"><div><h3>Delete account</h3><p>Permanently remove this account, addresses and cart.</p></div><Button className="user-danger-button" disabled={self || linked || mutation.isPending} onClick={() => open('delete')}><Icon name="trash" />Delete account</Button></div>
          {self && <p className="user-action-note"><Icon name="lock" />You cannot change your own role, revoke your sessions here or delete your own account.</p>}
          {linked && <p className="user-action-note"><Icon name="lock" />Deletion is unavailable because this account has orders, shipment history or a payment profile. Store records are retained.</p>}
        </section>
      </aside>
    </div>
    <Modal open={!!action} onClose={() => setAction(null)} dismissible={!mutation.isPending} label="Confirm account action" className="admin-user-dialog">
      <h2>{action === 'role' ? `Make ${user.firstName} ${newRole}?` : action === 'delete' ? 'Delete account permanently?' : 'Revoke all current sessions?'}</h2>
      <p>{action === 'role' ? `This changes ${user.email} to ${newRole} and signs them out. Admins have access to customer and store management.` : action === 'delete' ? 'This permanently removes the account, addresses and cart. This action cannot be undone.' : 'The user will be signed out on their next request. They can sign in again with their password.'}</p>
      <form onSubmit={(event) => { event.preventDefault(); run(action, action === 'role' ? { role: newRole, expectedRole: user.role } : action === 'delete' ? { confirmEmail } : {}); }}>
        {action === 'delete' && <label>Type {user.email} to confirm<input className="ui-input" autoComplete="off" required value={confirmEmail} onChange={(event) => setConfirmEmail(event.target.value)} /></label>}
        {mutation.isError && <MutationError error={mutation.error} />}
        <div className="admin-user-actions"><Button disabled={mutation.isPending} onClick={() => setAction(null)}>Cancel</Button><Button type="submit" loading={mutation.isPending} disabled={action === 'delete' && confirmEmail !== user.email}>Confirm {action === 'delete' ? 'deletion' : action === 'role' ? 'role change' : 'session revocation'}</Button></div>
      </form>
    </Modal>
  </div>;
}
