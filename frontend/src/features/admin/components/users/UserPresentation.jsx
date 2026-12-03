import { useState } from 'react';
import { Badge } from '../../../../components/ui/Badge';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { formatUserDate, relativeUserDate, userName } from '../../utils/userDisplay';

export function UserAvatar({ user, large = false }) {
  const name = userName(user);
  const tone = [...name].reduce((hash, letter) => (hash * 31 + letter.codePointAt(0)) >>> 0, 0) % 4;
  const initials = `${user.firstName.trim().slice(0, 1)}${user.lastName.trim().slice(0, 1)}`.toUpperCase();
  return <span className={`user-avatar user-avatar-${tone}${large ? ' user-avatar-large' : ''}`} aria-hidden="true">{initials}</span>;
}

export function UserRoleBadge({ role }) {
  return <Badge className={`user-pill user-pill-${role === 'admin' ? 'admin' : 'neutral'}`}>{role === 'admin' ? 'Admin' : 'Customer'}</Badge>;
}

export function UserEmailStatus({ verifiedAt }) {
  return <span title={verifiedAt ? formatUserDate(verifiedAt) : 'Email has not been verified'}>
    <Badge className={`user-pill user-pill-${verifiedAt ? 'success' : 'warning'}`}><Icon name={verifiedAt ? 'check' : 'info'} />{verifiedAt ? 'Verified' : 'Unverified'}</Badge>
  </span>;
}

export function UserDate({ value, relative = false }) {
  return value ? <time dateTime={value} title={`${formatUserDate(value)} (Stockholm time)`}>{relative ? relativeUserDate(value) : formatUserDate(value)}</time> : <span className="user-muted">—</span>;
}

export function CopyUserId({ value }) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(value); setFeedback('User ID copied.'); }
    catch { setFeedback('Could not copy. Select and copy the full ID below.'); }
  }
  return <div className="user-copy">
    <div className="user-copy-value"><code title={value}>{value.slice(0, 8)}…{value.slice(-4)}</code><Button className="user-icon-button" title="Copy" aria-label="Copy user ID" onClick={copy}><Icon name="copy" /></Button></div>
    <span className="user-copy-feedback" role="status">{feedback}</span>
    {feedback.startsWith('Could not') && <code className="user-copy-fallback">{value}</code>}
  </div>;
}

export function UserEmptyState({ icon, children, action, compact = false }) {
  return <div className={`user-empty${compact ? ' user-empty-compact' : ''}`}><span className="user-empty-icon"><Icon name={icon} /></span><p>{children}</p>{action}</div>;
}

export function UserListSkeleton() {
  return <div className="user-loading" role="status" aria-label="Loading users"><span className="sr-only">Loading users…</span>
    {Array.from({ length: 5 }, (_, index) => <div className="user-skeleton-row" key={index} aria-hidden="true"><span className="user-skeleton user-skeleton-avatar" /><span className="user-skeleton user-skeleton-name" /><span className="user-skeleton user-skeleton-pill" /><span className="user-skeleton user-skeleton-pill" /></div>)}
  </div>;
}
