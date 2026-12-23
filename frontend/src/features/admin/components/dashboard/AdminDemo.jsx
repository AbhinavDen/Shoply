import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminPageHeader } from '../../../../components/layout/admin/AdminPageHeader';
import { formatCurrency } from '../../../../utils/formatCurrency';
import { Metric, OrderActivity, OrderBreakdown } from './DashboardPanels';
import { getSampleDashboard } from '../../utils/sampleDashboard';
import '../../../../components/layout/admin/admin-theme.css';

export function AdminDemo() {
  const [days, setDays] = useState(14);
  const { orders, grossPaymentsMinor, refundsMinor } = getSampleDashboard(days);

  return (
    <div className="admin-layout admin-demo">
      <main id="content" className="admin-overview" tabIndex={-1}>
        <AdminPageHeader
          title="Admin dashboard demo"
          description="Explore order activity and payment summaries with synthetic data in this read-only preview."
          actions={<Link className="button secondary" to="/">Back to storefront</Link>}
        />
        <div className="dashboard-heading-actions mb-4">
          <label htmlFor="demo-period">Sample period</label>
          <select id="demo-period" className="ui-select" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
          </select>
        </div>
        <section className="dashboard-metrics" aria-label="Sample store metrics">
          <Metric label="Orders placed" value={orders.total} detail="Selected sample period" icon="bag" />
          <Metric label="Net payments" value={formatCurrency(grossPaymentsMinor - refundsMinor)} detail={`Gross ${formatCurrency(grossPaymentsMinor)} · Refunded ${formatCurrency(refundsMinor)}`} icon="card" />
          <Metric label="Active products" value={64} detail="Sample catalog" icon="products" />
          <Metric label="Stock alerts" value={3} detail="1 out of stock · 2 low" icon="info" />
        </section>
        <div className="dashboard-charts-grid">
          <OrderActivity orders={orders} />
          <OrderBreakdown orders={orders} />
        </div>
      </main>
    </div>
  );
}
