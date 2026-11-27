import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useAdminOrders } from '../../hooks/useAdminOrders';
import { customerName, orderDate, orderReference, orderStatuses, paymentStatuses } from '../../utils/adminOrders';
import { OrderStatusBadge } from './OrderStatusBadge';
import './admin-orders.css';

function OrderFilters({ filters, onApply, onReset }) {
  const [q, setQ] = useState(filters.q);
  const [status, setStatus] = useState(filters.status);
  const [paymentStatus, setPaymentStatus] = useState(filters.paymentStatus);
  return <form className="admin-order-filters" role="search" aria-label="Search orders" onSubmit={(event) => {
    event.preventDefault(); onApply({ q: q.trim(), status, paymentStatus });
  }}>
    <label className="admin-order-search">Search orders
      <span className="admin-order-search-input"><Icon name="search" /><input className="ui-input" type="search" maxLength={120} placeholder="Order number, customer name or email" value={q} onChange={(event) => setQ(event.target.value)} /></span>
    </label>
    <label>Order status<select className="ui-select" value={status} onChange={(event) => setStatus(event.target.value)}>
      <option value="all">All order statuses</option>{Object.entries(orderStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>Payment status<select className="ui-select" value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>
      <option value="all">All payment statuses</option>{Object.entries(paymentStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <div className="admin-order-filter-actions"><Button type="submit">Apply filters</Button><Button variant="text" type="button" onClick={onReset}>Reset</Button></div>
  </form>;
}

export function AdminOrderList() {
  const [params, setParams] = useSearchParams();
  const filters = { q: params.get('q') || '', status: params.get('status') || 'all', paymentStatus: params.get('paymentStatus') || 'all', page: params.get('page') || '1' };
  const query = useAdminOrders(filters);
  const filtered = filters.q || filters.status !== 'all' || filters.paymentStatus !== 'all';
  function apply(values) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value && value !== 'all') next.set(key, value);
    setParams(next);
  }
  function changePage(page) { setParams({ ...filters, page: String(page) }); }
  const data = query.data;
  return <div className="admin-orders-panel">
    <OrderFilters key={params.toString()} filters={filters} onApply={apply} onReset={() => setParams({})} />
    {query.isPending ? <div className="admin-orders-state" role="status"><span className="admin-orders-state-icon"><Icon name="bag" /></span><p>Loading orders…</p></div>
      : query.isError ? <div className="admin-orders-state" role="alert"><Icon name="info" /><h2>We couldn’t load orders</h2><p>{query.error.message}</p><Button onClick={() => query.refetch()} loading={query.isFetching}>Try again</Button></div>
        : <>
          <div className="admin-orders-meta"><p role="status"><strong>{data.pagination.total}</strong> {data.pagination.total === 1 ? 'order' : 'orders'}{filtered ? ' matching your filters' : ' in your store'}</p><span>Newest first · SEK</span></div>
          {data.orders.length ? <div className="admin-orders-table-wrap" aria-busy={query.isFetching}>
            <table className="admin-orders-table"><caption className="sr-only">Orders with customer, total, payment status and order status</caption>
              <thead><tr><th scope="col">Order</th><th scope="col">Date placed</th><th scope="col">Customer</th><th scope="col">Total</th><th scope="col">Payment</th><th scope="col">Order status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{data.orders.map((order) => <tr key={order.id}>
                <th scope="row"><span className="admin-order-reference">{orderReference(order.id)}</span><small>{order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}</small></th>
                <td data-label="Date placed"><time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time></td>
                <td data-label="Customer"><div className="admin-order-customer"><span className="admin-order-avatar" aria-hidden="true">{customerName(order.customer).slice(0, 1).toUpperCase()}</span><div><strong>{customerName(order.customer)}</strong><small>{order.customer.email}</small></div></div></td>
                <td data-label="Total" className="admin-order-money">{formatCurrency(order.totalMinor)}</td>
                <td data-label="Payment"><OrderStatusBadge status={order.paymentStatus} payment /></td>
                <td data-label="Order status"><OrderStatusBadge status={order.status} /></td>
                <td className="admin-order-view"><Link to={`/admin/orders/${order.id}${params.size ? `?${params}` : ''}`} aria-label={`View order ${orderReference(order.id)}`}>View order<Icon name="chevron" /></Link></td>
              </tr>)}</tbody>
            </table>
          </div> : <div className="admin-orders-state"><span className="admin-orders-state-icon"><Icon name="bag" /></span><h2>{data.pagination.total ? 'No orders on this page' : filtered ? 'No matching orders' : 'No orders yet'}</h2><p>{filtered ? 'Try a different search or reset your filters.' : 'Orders will appear here when customers place them.'}</p>{(filtered || Number(filters.page) > 1) && <Button onClick={() => setParams({})}>Show all orders</Button>}</div>}
          {(data.pagination.totalPages > 1 || Number(filters.page) > 1) && <nav className="admin-orders-pagination" aria-label="Order pages">
            <span>Page {data.pagination.page} of {data.pagination.totalPages || 1}</span><div><Button disabled={Number(filters.page) <= 1 || query.isFetching} onClick={() => changePage(Number(filters.page) - 1)}><Icon name="back" />Previous</Button><Button disabled={Number(filters.page) >= data.pagination.totalPages || query.isFetching} onClick={() => changePage(Number(filters.page) + 1)}>Next<Icon name="back" className="admin-order-next" /></Button></div>
          </nav>}
        </>}
  </div>;
}
