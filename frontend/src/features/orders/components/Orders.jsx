import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { useOrders } from '../hooks/useOrders';
import { OrderCard } from './OrderCard';
import '../styles/orders.css';

function OrderSearch({ query, onSearch }) {
  const [value, setValue] = useState(query);
  return <form className="orders-search" role="search" aria-label="Search your orders" onSubmit={(event) => { event.preventDefault(); onSearch(value.trim()); }}>
    <label><span className="sr-only">Search all orders</span><Icon name="search" /><input type="search" placeholder="Search all orders" value={value} maxLength={120} onChange={(event) => setValue(event.target.value)} /></label>
    <Button type="submit">Search orders</Button>
  </form>;
}

export function Orders() {
  const { data: user } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = { q: params.get('q') || '', period: params.get('period') || '3', tab: params.get('tab') || 'all', page: params.get('page') || '1' };
  const query = useOrders(user?.id, filters);
  function update(values) {
    setParams({ ...filters, page: '1', ...values });
  }
  const total = query.data?.pagination.total || 0;
  return <div className="orders-page">
    <header className="orders-page-heading"><h1>Your orders</h1><OrderSearch key={filters.q} query={filters.q} onSearch={(q) => update({ q })} /></header>
    <nav className="orders-tabs" aria-label="Order views">
      <button type="button" aria-current={filters.tab === 'all' ? 'page' : undefined} onClick={() => update({ tab: 'all' })}>Orders</button>
      <button type="button" disabled title="Coming soon">Buy again</button>
      <button type="button" aria-current={filters.tab === 'unsent' ? 'page' : undefined} onClick={() => update({ tab: 'unsent' })}>Not yet sent</button>
    </nav>
    <div className="orders-toolbar"><label><span>{query.isSuccess ? <><strong>{total} {total === 1 ? 'order' : 'orders'}</strong> placed in</> : 'Show orders from'}</span>
      <select aria-label="Order date range" value={filters.period} onChange={(event) => update({ period: event.target.value })}>
        <option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12">Last year</option><option value="all">All time</option>
      </select></label><Button variant="text" disabled title="Coming soon">View transactions</Button>
    </div>
    {query.isPending ? <div className="orders-message" role="status">Loading your orders…</div>
      : query.isError ? <div className="orders-message" role="alert"><Icon name="info" /><h2>We couldn’t load your orders</h2><p>Please try again in a moment.</p><Button loading={query.isFetching} onClick={() => query.refetch()}>Retry orders</Button></div>
        : query.data.orders.length ? <div className="orders-list" aria-busy={query.isFetching}>{query.data.orders.map((order) => <OrderCard key={order.id} order={order} />)}</div>
          : <div className="orders-message"><Icon name="bag" /><h2>{filters.q || filters.tab === 'unsent' ? 'No matching orders' : 'No orders yet.'}</h2><p>{filters.q || filters.tab === 'unsent' ? 'Try another search or change the date range.' : 'Your purchases will appear here. Try a wider date range to see older orders.'}</p><Link className="button primary" to="/products">Explore products</Link></div>}
    {query.data?.pagination.totalPages > 1 && <nav className="orders-pagination" aria-label="Order pages"><Button disabled={Number(filters.page) <= 1 || query.isFetching} onClick={() => update({ page: String(Number(filters.page) - 1) })}>Previous</Button><span>Page {filters.page} of {query.data.pagination.totalPages}</span><Button disabled={Number(filters.page) >= query.data.pagination.totalPages || query.isFetching} onClick={() => update({ page: String(Number(filters.page) + 1) })}>Next</Button></nav>}
  </div>;
}
