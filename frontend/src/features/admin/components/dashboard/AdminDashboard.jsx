import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../../../components/ui/Button';
import { Icon } from '../../../../components/ui/Icon';
import { AdminPageHeader } from '../../../../components/layout/admin/AdminPageHeader';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { useDashboard } from '../../hooks/useDashboard';
import { customerName, orderReference } from '../../utils/adminOrders';
import { counted, dashboardDate } from '../../utils/dashboard';
import { StockWatch } from './StockWatch';
import { OrderStatusBadge } from '../orders/OrderStatusBadge';
import '../orders/admin-orders.css';
import { Metric, OrderActivity, OrderBreakdown } from './DashboardPanels';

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
