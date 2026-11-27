import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../auth';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useDashboard } from '../../hooks/useDashboard';
import { customerName, orderDate, orderReference, orderStatuses } from '../../utils/adminOrders';
import { OrderStatusBadge } from '../orders/OrderStatusBadge';
import '../orders/admin-orders.css';
import './dashboard.css';

function Metric({ label, value, detail, icon, to }) {
  return <Link className="dashboard-metric" to={to}><div className="dashboard-metric-label"><span>{label}</span><Icon name={icon} /></div><strong>{value}</strong><span>{detail}</span></Link>;
}

function OrderActivity({ orders }) {
  const highest = Math.max(0, ...orders.daily.map((day) => day.count));
  const maximum = Math.max(2, Math.ceil(highest / 2) * 2);
  const width = 672 / Math.max(orders.daily.length, 1);
  return <section className="dashboard-card dashboard-activity" aria-labelledby="activity-title">
    <header className="dashboard-card-heading"><div><h2 id="activity-title">Order activity</h2><p>Orders placed each day · Stockholm time</p></div><span className="dashboard-card-pill">{orders.total} total</span></header>
    {orders.total ? <>
      <svg className="dashboard-chart" viewBox="0 0 720 210" role="img" aria-labelledby="order-chart-title" aria-describedby="order-chart-description">
        <title id="order-chart-title">Daily order volume</title><desc id="order-chart-description">{orders.total} orders placed in the selected period. Daily counts are available in the table below.</desc>
        {[0, 1, 2].map((line) => <g key={line}><line x1="36" x2="708" y1={20 + line * 80} y2={20 + line * 80} className="dashboard-grid-line" /><text x="28" y={24 + line * 80} textAnchor="end">{Math.round(maximum * (1 - line / 2))}</text></g>)}
        {orders.daily.map((day, index) => <rect key={day.date} x={38 + index * width} y={180 - day.count / maximum * 160} width={Math.max(1, width - 4)} height={day.count / maximum * 160} rx="2" className="dashboard-chart-bar"><title>{day.date}: {day.count} orders</title></rect>)}
        <text x="36" y="204">{orders.daily[0]?.date}</text><text x="708" y="204" textAnchor="end">{orders.daily.at(-1)?.date}</text>
      </svg>
      <details className="dashboard-chart-data"><summary>View daily counts</summary><div><table><caption className="sr-only">Daily order counts</caption><thead><tr><th scope="col">Date</th><th scope="col">Orders</th></tr></thead><tbody>{orders.daily.map((day) => <tr key={day.date}><th scope="row">{day.date}</th><td>{day.count}</td></tr>)}</tbody></table></div></details>
    </> : <div className="dashboard-empty"><Icon name="bag" /><h3>No orders in this period</h3><p>Try a wider period or come back after your next sale.</p></div>}
  </section>;
}

function OrderBreakdown({ orders }) {
  const counts = new Map(orders.statuses.map((item) => [item.status, item.count]));
  return <section className="dashboard-card" aria-labelledby="order-breakdown-title"><header className="dashboard-card-heading"><div><h2 id="order-breakdown-title">Orders by status</h2><p>Orders placed in the selected period</p></div></header>
    <ul className="dashboard-status-list">{Object.entries(orderStatuses).map(([status, label]) => <li key={status}><div><span>{label}</span><strong>{counts.get(status) || 0}</strong></div><div className="dashboard-progress" aria-hidden="true"><span style={{ width: `${orders.total ? (counts.get(status) || 0) / orders.total * 100 : 0}%` }} /></div></li>)}</ul>
  </section>;
}

function RecentOrders({ orders }) {
  return <section className="dashboard-card" aria-labelledby="recent-orders-title"><header className="dashboard-card-heading"><div><h2 id="recent-orders-title">Latest orders</h2><p>Most recent across all dates</p></div><Link to="/admin/orders">View all<Icon name="back" /></Link></header>
    {orders.recent.length ? <ul className="dashboard-recent-orders">{orders.recent.map((order) => <li key={order.id}><div className="dashboard-order-icon"><Icon name="bag" /></div><div className="dashboard-recent-main"><Link to={`/admin/orders/${order.id}`}>{orderReference(order.id)}</Link><span>{customerName(order.customer)} · {orderDate(order.createdAt)}</span></div><div className="dashboard-recent-end"><strong>{formatCurrency(order.totalMinor)}</strong><OrderStatusBadge status={order.status} /></div></li>)}</ul> : <div className="dashboard-empty"><Icon name="bag" /><p>Your store has no orders yet.</p><Link to="/admin/orders">Go to orders</Link></div>}
  </section>;
}

export function AdminDashboard() {
  const { data: user } = useAuth();
  const [params, setParams] = useSearchParams();
  const days = params.get('days') || '30';
  const query = useDashboard(days);
  const data = query.data;
  return <main className="admin-overview">
    <header className="dashboard-heading"><div><span className="dashboard-eyebrow">Your store at a glance</span><h1>Admin dashboard</h1><p><span>Welcome, {user?.firstName}.</span> Here’s what’s happening at Shoply.</p></div><div className="dashboard-heading-actions"><label><span className="sr-only">Dashboard period</span><select className="ui-select" value={days} onChange={(event) => setParams({ days: event.target.value })}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label><Button aria-label="Refresh dashboard" loading={query.isFetching} onClick={() => query.refetch()}><Icon name="locate" />Refresh</Button></div></header>
    {query.isPending ? <div className="dashboard-loading" role="status"><span className="sr-only">Loading dashboard…</span>{Array.from({ length: 4 }, (_, index) => <div key={index} aria-hidden="true" />)}</div>
      : query.isError ? <section className="dashboard-card dashboard-empty" role="alert"><Icon name="info" /><h2>We couldn’t load the dashboard</h2><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Try again</Button></section>
        : <>
          <div className="dashboard-report-meta"><span><span className="dashboard-saved-dot" />Saved store records</span><span>Updated {new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: data.period.timezone }).format(new Date(data.period.endAt))} · Stockholm time</span></div>
          <section className="dashboard-metrics" aria-label="Store metrics">
            <Metric label="Orders placed" value={data.orders.total} detail={`${data.orders.customers} customers placed orders · selected period`} icon="bag" to="/admin/orders" />
            <Metric label="Successful payments" value={formatCurrency(data.payments.successfulPaymentsMinor)} detail="Gross saved payments · selected period" icon="card" to="/admin/orders?paymentStatus=succeeded" />
            <Metric label="Active products" value={data.products.active} detail={`${data.products.total} products in your catalog · current`} icon="products" to="/admin/products?status=active" />
            <Metric label="Low stock variants" value={data.products.lowStock} detail="1–5 units available · active catalog" icon="info" to="/admin/products" />
          </section>
          <section className="dashboard-attention" aria-labelledby="attention-title"><div><Icon name="info" /><h2 id="attention-title">Needs attention</h2><span>Current store totals</span></div><div className="dashboard-attention-items">
            <Link to="/admin/orders"><strong>{data.orders.readyToShip}</strong><span>Ready to ship</span></Link>
            <Link to="/admin/orders?status=pending_payment"><strong>{data.orders.awaitingPayment}</strong><span>Awaiting payment</span></Link>
            <Link to="/admin/orders"><strong>{data.payments.needsReview}</strong><span>Payment reviews</span></Link>
            <Link to="/admin/orders"><strong>{data.orders.pendingCancellations}</strong><span>Pending cancellations</span></Link>
          </div></section>
          <div className="dashboard-charts-grid"><OrderActivity orders={data.orders} /><OrderBreakdown orders={data.orders} /></div>
          <div className="dashboard-bottom-grid"><RecentOrders orders={data.orders} /><section className="dashboard-card" aria-labelledby="stock-title"><header className="dashboard-card-heading"><div><h2 id="stock-title">Stock watch</h2><p>{data.products.outOfStock} out of stock · {data.products.lowStock} low stock variants</p></div><Link to="/admin/products">Catalog<Icon name="back" /></Link></header>
            <p className="dashboard-panel-note">Active variants on active products. Lowest stock first, up to 5 shown.</p>
            {data.products.stockAlerts.length ? <ul className="dashboard-stock-list">{data.products.stockAlerts.map((item) => <li key={item.sku}><div><Link to={`/admin/products/${item.productId}/edit`}>{item.name}</Link><span>{item.sku}</span></div><strong className={item.quantity === 0 ? 'dashboard-stock-zero' : ''}>{item.quantity} left</strong></li>)}</ul> : <div className="dashboard-empty"><Icon name="check" /><p>No active variants need restocking.</p></div>}
          </section></div>
          <section className="dashboard-footer-grid" aria-label="Catalog and payment context"><div className="dashboard-card dashboard-catalog-summary"><h2>Catalog overview</h2><div><Link to="/admin/products?status=draft"><strong>{data.products.draft}</strong>Draft</Link><Link to="/admin/products?status=archived"><strong>{data.products.archived}</strong>Archived</Link><Link to="/admin/products"><strong>{data.products.categories}</strong>Categories</Link></div><Link className="button primary" to="/admin/products/new"><Icon name="plus" />Create product</Link></div><div className="dashboard-card dashboard-payment-context"><Icon name="card" /><div><h2>Refunds submitted</h2><strong>{formatCurrency(data.orders.refundsSubmittedMinor)}</strong><p>Completed refund requests in the selected period. Bank processing may still be pending. Successful payments are shown gross, before these refunds; these figures are not profit or settlement confirmation.</p></div></div></section>
        </>}
  </main>;
}
