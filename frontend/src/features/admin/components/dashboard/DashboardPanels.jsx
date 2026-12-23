import { Link } from 'react-router-dom';
import { Icon } from '../../../../components/ui/Icon';
import { orderStatuses } from '../../utils/adminOrders';
import { counted, dashboardDate } from '../../utils/dashboard';
import './dashboard.css';

export function Metric({ label, value, detail, icon, to }) {
  const content = <><div className="dashboard-metric-label"><span>{label}</span><Icon name={icon} /></div><strong>{value}</strong><span>{detail}</span></>;
  return to
    ? <Link className="dashboard-metric" to={to}>{content}</Link>
    : <div className="dashboard-metric">{content}</div>;
}

export function OrderActivity({ orders }) {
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
      <div className="sr-only">
        <table>
          <caption>Daily order counts</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Orders</th></tr></thead>
          <tbody>{orders.daily.map((day) => <tr key={day.date}><th scope="row">{dashboardDate(day.date)}</th><td>{day.count}</td></tr>)}</tbody>
        </table>
      </div>
    </> : <div className="dashboard-empty"><Icon name="bag" /><h3>No orders in this period</h3><p>Try a wider period or come back after your next sale.</p></div>}
  </section>;
}

export function OrderBreakdown({ orders }) {
  const counts = new Map(orders.statuses.map((item) => [item.status, item.count]));
  return <section className="dashboard-card dashboard-breakdown" aria-labelledby="order-breakdown-title"><header className="dashboard-card-heading"><h2 id="order-breakdown-title">Orders by status</h2></header>
    <div className="dashboard-status-bar" aria-hidden="true">{Object.entries(orderStatuses).map(([status, label]) => <span key={status} className={`dashboard-status-color status-${status}`} style={{ width: `${orders.total ? (counts.get(status) || 0) / orders.total * 100 : 0}%` }} title={`${label}: ${counts.get(status) || 0}`} />)}</div>
    {!orders.total && <p className="dashboard-panel-note">No orders in this period.</p>}
    <ul className="dashboard-status-list">{Object.entries(orderStatuses).filter(([status]) => counts.get(status) > 0).map(([status, label]) => <li key={status}><span className={`dashboard-status-dot dashboard-status-color status-${status}`} aria-hidden="true" /><span>{label}</span><strong>{counts.get(status)}</strong></li>)}</ul>
    <details className="dashboard-zero-statuses"><summary>Show all statuses</summary><ul className="dashboard-status-list">{Object.entries(orderStatuses).filter(([status]) => !counts.get(status)).map(([status, label]) => <li key={status}><span className={`dashboard-status-dot dashboard-status-color status-${status}`} aria-hidden="true" /><span>{label}</span><strong>0</strong></li>)}</ul></details>
  </section>;
}
