import { Link } from 'react-router-dom';
import { Icon } from '../../../../components/ui/Icon';
import { counted } from '../../utils/dashboard';

export function StockWatch({ products }) {
  const groups = [
    { key: 'out', label: 'Out of stock', total: products.outOfStock, items: products.stockAlerts.filter((item) => item.quantity === 0) },
    { key: 'low', label: 'Low stock', total: products.lowStock, items: products.stockAlerts.filter((item) => item.quantity > 0) },
  ];
  return <section className="dashboard-card dashboard-stock" aria-labelledby="stock-title">
    <header className="dashboard-card-heading"><div><h2 id="stock-title">Stock watch</h2><p>Active variants · Up to 5 per group</p></div><Link to="/admin/products">Catalog<Icon name="back" /></Link></header>
    <div className="dashboard-stock-groups">{products.outOfStock + products.lowStock > 0 ? groups.filter((group) => group.total > 0).map((group) => <section key={group.key} className={`dashboard-stock-group dashboard-stock-${group.key}`} aria-label={group.label}>
      <h3>{group.label} <span className="dashboard-stock-count">{group.total}</span></h3>
      <ul className="dashboard-stock-list">{group.items.map((item) => <li key={item.sku}>
        <div><Link to={`/admin/products/${item.productId}/edit`}>{item.name}</Link><span>{item.sku}</span></div>
        <strong className={item.quantity === 0 ? 'dashboard-stock-zero' : ''}>{counted(item.quantity, 'unit')} left</strong>
        <Link to={`/admin/products/${item.productId}/edit`} aria-label={`Edit ${item.name}, ${item.sku}`}>Edit</Link>
      </li>)}</ul>
      {group.total > group.items.length && <Link className="dashboard-stock-more" to="/admin/products">+{group.total - group.items.length} more · Open catalog</Link>}
    </section>) : <div className="dashboard-empty"><Icon name="check" /><p>No active variants need restocking.</p></div>}</div>
  </section>;
}
