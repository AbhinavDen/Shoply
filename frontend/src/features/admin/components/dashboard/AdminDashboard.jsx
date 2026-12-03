import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { AdminPageHeader } from '../../../../components/layout/admin/AdminPageHeader';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useDashboard } from '../../hooks/useDashboard';
import { customerName, orderReference, orderStatuses } from '../../utils/adminOrders';
import { counted, dashboardDate } from '../../utils/dashboard';
import { StockWatch } from './StockWatch';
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
    <header className="dashboard-card-heading"><div><h2 id="activity-title">Order activity</h2><p>Orders placed each day</p></div><span className="dashboard-card-total">{counted(orders.total, 'order')}</span></header>
    {orders.total ? <>
      <svg className="dashboard-chart" viewBox="0 0 720 210" role="img" aria-labelledby="order-chart-title" aria-describedby="order-chart-description">
        <title id="order-chart-title">Daily order volume</title><desc id="order-chart-description">{counted(orders.total, 'order')} placed in the selected period. Daily counts are available in the table below.</desc>
        {[0, 1, 2].map((line) => <g key={line}><line x1="36" x2="708" y1={20 + line * 80} y2={20 + line * 80} className="dashboard-grid-line" /><text x="28" y={24 + line * 80} textAnchor="end">{Math.round(maximum * (1 - line / 2))}</text></g>)}
        {orders.daily.map((day, index) => <rect key={day.date} x={38 + index * width} y={180 - day.count / maximum * 160} width={Math.max(1, width - 4)} height={day.count / maximum * 160} rx="2" className="dashboard-chart-bar"><title>{dashboardDate(day.date)}: {counted(day.count, 'order')}</title></rect>)}
        <text x="36" y="204">{orders.daily[0] && dashboardDate(orders.daily[0].date)}</text><text x="708" y="204" textAnchor="end">{orders.daily.at(-1) && dashboardDate(orders.daily.at(-1).date)}</text>
      </svg>
      <table className="sr-only"><caption>Daily order counts</caption><thead><tr><th scope="col">Date</th><th scope="col">Orders</th></tr></thead><tbody>{orders.daily.map((day) => <tr key={day.date}><th scope="row">{dashboardDate(day.date)}</th><td>{day.count}</td></tr>)}</tbody></table>
    </> : <div className="dashboard-empty"><Icon name="bag" /><h3>No orders in this period</h3><p>Try a wider period or come back after your next sale.</p></div>}
  </section>;
}

function OrderBreakdown({ orders }) {
  const counts = new Map(orders.statuses.map((item) => [item.status, item.count]));
  return <section className="dashboard-card dashboard-breakdown" aria-labelledby="order-breakdown-title"><header className="dashboard-card-heading"><h2 id="order-breakdown-title">Orders by status</h2></header>
    <div className="dashboard-status-bar" aria-hidden="true">{Object.entries(orderStatuses).map(([status, label]) => <span key={status} className={`dashboard-status-color status-${status}`} style={{ width: `${orders.total ? (counts.get(status) || 0) / orders.total * 100 : 0}%` }} title={`${label}: ${counts.get(status) || 0}`} />)}</div>
    {!orders.total && <p className="dashboard-panel-note">No orders in this period.</p>}
    <ul className="dashboard-status-list">{Object.entries(orderStatuses).filter(([status]) => counts.get(status) > 0).map(([status, label]) => <li key={status}><span className={`dashboard-status-dot dashboard-status-color status-${status}`} aria-hidden="true" /><span>{label}</span><strong>{counts.get(status)}</strong></li>)}</ul>
    <details className="dashboard-zero-statuses"><summary>Show all statuses</summary><ul className="dashboard-status-list">{Object.entries(orderStatuses).filter(([status]) => !counts.get(status)).map(([status, label]) => <li key={status}><span className={`dashboard-status-dot dashboard-status-color status-${status}`} aria-hidden="true" /><span>{label}</span><strong>0</strong></li>)}</ul></details>
  </section>;
}

function RecentOrders({ orders }) {
  return <section className="dashboard-card" aria-labelledby="recent-orders-title"><header className="dashboard-card-heading"><div><h2 id="recent-orders-title">Latest orders</h2><p>Most recent across all dates</p></div><Link to="/admin/orders">View all<Icon name="back" /></Link></header>
    {orders.recent.length ? <ul className="dashboard-recent-orders">{orders.recent.map((order) => <li key={order.id}><Link className="dashboard-order-row" to={`/admin/orders/${order.id}`}><div className="dashboard-order-icon"><Icon name="bag" /></div><div className="dashboard-recent-main"><strong>{orderReference(order.id)}</strong><span>{customerName(order.customer)} · {dashboardDate(order.createdAt)} · {counted(order.itemCount, 'item')}</span></div><div className="dashboard-recent-end"><strong>{formatCurrency(order.totalMinor)}</strong><OrderStatusBadge status={order.status} /></div></Link></li>)}</ul> : <div className="dashboard-empty"><Icon name="bag" /><p>Your store has no orders yet.</p><Link to="/admin/orders">Go to orders</Link></div>}
  </section>;
}

export function AdminDashboard() {
  const [params, setParams] = useSearchParams();
  const days = params.get('days') || '30';
  const query = useDashboard(days);
  const data = query.data;
  return <main className="admin-overview">
    <AdminPageHeader title="Dashboard" actions={<div className="dashboard-heading-tools"><div className="dashboard-heading-actions"><label><span className="sr-only">Dashboard period</span><select className="ui-select" value={days} onChange={(event) => setParams({ days: event.target.value })}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label><Button aria-label="Refresh dashboard" loading={query.isFetching} onClick={() => query.refetch()}><Icon name="refresh" />Refresh</Button></div>
      {data && !query.isError && <span className="dashboard-report-meta"><span className="dashboard-saved-dot" />Updated {new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: data.period.timezone }).format(new Date(data.period.endAt))} · Stockholm time</span>}
    </div>} />
    {query.isPending ? <div className="dashboard-loading" role="status"><span className="sr-only">Loading dashboard…</span>{Array.from({ length: 4 }, (_, index) => <div key={index} aria-hidden="true" />)}</div>
      : query.isError ? <section className="dashboard-card dashboard-empty" role="alert"><Icon name="info" /><h2>We couldn’t load the dashboard</h2><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Try again</Button></section>
        : <>
          <section className="dashboard-metrics" aria-label="Store metrics">
            <Metric label="Orders placed" value={data.orders.total} detail={`${counted(data.orders.customers, 'customer')} placed orders · selected period`} icon="bag" to="/admin/orders" />
            <Metric label="Net payments" value={formatCurrency(data.payments.successfulPaymentsMinor - data.orders.refundsSubmittedMinor)} detail={`Gross ${formatCurrency(data.payments.successfulPaymentsMinor)} · Refunded ${formatCurrency(data.orders.refundsSubmittedMinor)}`} icon="card" to="/admin/orders?paymentStatus=succeeded" />
            <Metric label="Active products" value={data.products.active} detail="Current catalog" icon="products" to="/admin/products?status=active" />
            <Metric label="Stock alerts" value={data.products.outOfStock + data.products.lowStock} detail={`${data.products.outOfStock} out of stock · ${data.products.lowStock} low`} icon="info" to="/admin/products" />
          </section>
          <section className="dashboard-attention" aria-labelledby="attention-title"><div><span className="dashboard-attention-alert"><Icon name="info" /></span><span className="dashboard-attention-calm"><Icon name="check" /></span><h2 id="attention-title"><span className="dashboard-attention-alert">Needs attention</span><span className="dashboard-attention-calm">Nothing needs attention</span></h2><span>Current store totals</span></div><div className="dashboard-attention-items">
            <Link to="/admin/orders" data-active={data.orders.readyToShip > 0}><strong>{data.orders.readyToShip}</strong><span>Ready to ship</span></Link>
            <Link to="/admin/orders?status=pending_payment" data-active={data.orders.awaitingPayment > 0}><strong>{data.orders.awaitingPayment}</strong><span>Awaiting payment</span></Link>
            <Link to="/admin/orders" data-active={data.payments.needsReview > 0}><strong>{data.payments.needsReview}</strong><span>Payment reviews</span></Link>
            <Link to="/admin/orders" data-active={data.orders.pendingCancellations > 0}><strong>{data.orders.pendingCancellations}</strong><span>Pending cancellations</span></Link>
          </div></section>
          <div className="dashboard-charts-grid"><OrderActivity orders={data.orders} /><OrderBreakdown orders={data.orders} /></div>
          <div className="dashboard-bottom-grid"><RecentOrders orders={data.orders} /><StockWatch products={data.products} /></div>
          <section className="dashboard-footer-grid" aria-label="Catalog and payment context"><div className="dashboard-card dashboard-catalog-summary"><h2>Catalog overview</h2><div><Link to="/admin/products?status=draft"><strong>{data.products.draft}</strong>Draft</Link><Link to="/admin/products?status=archived"><strong>{data.products.archived}</strong>Archived</Link><Link to="/admin/products"><strong>{data.products.categories}</strong>Categories</Link></div><Link className="button primary" to="/admin/products/new"><Icon name="plus" />Create product</Link></div><div className="dashboard-card dashboard-payment-context"><div className="dashboard-metric-label"><h2>Refunds submitted</h2><span className="dashboard-refund-info"><button type="button" aria-label="About refunds submitted" aria-describedby="refund-description"><Icon name="info" /></button><span id="refund-description" role="tooltip">Completed refund requests in the selected period. Bank processing may still be pending. Successful payments are shown gross, before these refunds; these figures are not profit or settlement confirmation.</span></span></div><strong>{formatCurrency(data.orders.refundsSubmittedMinor)}</strong><span>Selected period</span></div></section>
        </>}
  </main>;
}
