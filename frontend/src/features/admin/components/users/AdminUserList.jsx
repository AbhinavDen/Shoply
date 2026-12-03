import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { AdminPageHeader } from '../../../../components/layout/admin/AdminPageHeader';
import { useAdminUsers } from '../../hooks/useAdminUsers';
import { userName } from '../../utils/userDisplay';
import { UserAvatar, UserDate, UserEmailStatus, UserEmptyState, UserListSkeleton, UserRoleBadge } from './UserPresentation';
import './admin-users.css';

function UserFilters({ filters, onApply, onReset }) {
  const [q, setQ] = useState(filters.q);
  const [role, setRole] = useState(filters.role);
  const search = useRef(null);
  const active = !!filters.q || filters.role !== 'all' || !!q || role !== 'all';
  useEffect(() => {
    function focusSearch(event) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
      event.preventDefault(); search.current?.focus();
    }
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);
  return <form className="admin-user-filters" role="search" aria-label="Search users" onSubmit={(event) => {
    event.preventDefault(); onApply({ q: q.trim(), role });
  }}>
    <div className="user-search"><Icon name="search" /><label className="sr-only" htmlFor="admin-user-search">Search users</label>
      <input ref={search} id="admin-user-search" className="ui-input" type="search" maxLength={120} placeholder="Search name, email, phone or ID" value={q} onChange={(event) => setQ(event.target.value)} aria-keyshortcuts="/" /><kbd aria-hidden="true">/</kbd>
    </div>
    <label className="user-role-filter"><span className="sr-only">Role</span><select className="ui-select" value={role} onChange={(event) => setRole(event.target.value)}><option value="all">All roles</option><option value="customer">Customer</option><option value="admin">Admin</option></select></label>
    <Button variant="primary" type="submit" size="sm">Apply filters</Button>
    {active && <Button variant="text" onClick={() => { setQ(''); setRole('all'); onReset(); }}>Clear</Button>}
  </form>;
}

export function AdminUserList() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const filters = { q: params.get('q') || '', role: params.get('role') || 'all', page: params.get('page') || '1' };
  const query = useAdminUsers(filters);
  const data = query.data;
  function apply(values) { setParams(Object.fromEntries(Object.entries(values).filter(([, value]) => value && value !== 'all'))); }
  const pagination = data?.pagination;
  const first = data?.users.length ? (pagination.page - 1) * pagination.limit + 1 : 0;
  const last = data?.users.length ? first + data.users.length - 1 : 0;
  return <>
    <AdminPageHeader title="Users" description="Browse customer accounts and manage access." metadata={data && <span className="user-count" role="status">{pagination.total} {pagination.total === 1 ? 'user' : 'users'}</span>} />
    <div className="user-list-panel">
      <UserFilters key={params.toString()} filters={filters} onApply={apply} onReset={() => setParams({})} />
      {query.isPending ? <UserListSkeleton />
        : query.isError ? <div className="user-load-error" role="alert"><Icon name="info" /><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Try again</Button></div>
          : <>
            {data.users.length ? <div className="user-table-wrap" aria-busy={query.isFetching}><table className="user-table" role="table">
              <caption className="sr-only">Store users, newest first</caption><thead role="rowgroup"><tr role="row"><th scope="col">User</th><th scope="col">Phone</th><th scope="col">Role</th><th scope="col">Email status</th><th scope="col" aria-sort="descending"><span className="user-sorted-heading">Joined<Icon name="back" /></span></th><th scope="col"><span className="sr-only">Open user</span></th></tr></thead>
              <tbody role="rowgroup">{data.users.map((user) => <tr key={user.id} className="user-table-row" role="row" onClick={(event) => {
                if (!event.target.closest('a, button') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !window.getSelection()?.toString()) navigate(`/admin/users/${user.id}`);
              }}>
                <th scope="row" role="rowheader"><div className="user-identity"><UserAvatar user={user} /><div><Link className="user-row-link" to={`/admin/users/${user.id}`} aria-label={`View ${userName(user)}`}>{userName(user)}</Link><span className="user-email">{user.email}</span></div></div></th>
                <td className="user-phone" data-label="Phone" role="cell">{user.phoneNumber || '—'}</td>
                <td className="user-role-cell" role="cell"><UserRoleBadge role={user.role} /></td>
                <td className="user-email-cell" role="cell"><UserEmailStatus verifiedAt={user.emailVerifiedAt} /></td>
                <td className="user-joined-cell" role="cell"><UserDate value={user.createdAt} relative /></td>
                <td className="user-row-chevron" aria-hidden="true"><Icon name="chevron" /></td>
              </tr>)}</tbody>
            </table></div> : <UserEmptyState icon="search" action={<Button onClick={() => setParams({})}>Clear filters</Button>}>No users match your filters</UserEmptyState>}
            <nav className="user-list-footer" aria-label="User pages"><span>Showing {first}–{last} of {pagination.total}</span><div>
              <Button className="user-icon-button" aria-label="Previous page" title="Previous page" disabled={pagination.page <= 1 || query.isFetching} onClick={() => setParams({ ...filters, page: String(pagination.page - 1) })}><Icon name="back" /></Button>
              <span className="user-page-number">{pagination.page} / {pagination.totalPages || 1}</span>
              <Button className="user-icon-button" aria-label="Next page" title="Next page" disabled={pagination.page >= pagination.totalPages || query.isFetching} onClick={() => setParams({ ...filters, page: String(pagination.page + 1) })}><Icon name="back" className="user-arrow-next" /></Button>
            </div></nav>
          </>}
    </div>
  </>;
}
