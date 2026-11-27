import { AdminOrderList } from '../../features/admin';
import { Icon } from '../../components/ui/Icon';

export default function AdminOrdersPage() {
  return (
    <main className="admin-orders">
      <header className="admin-orders-heading"><div><span className="admin-orders-eyebrow">Store operations</span><h1>Orders</h1><p className="muted">A clear view of every order, from checkout to delivery.</p></div><span className="admin-orders-mode-label"><Icon name="truck" />Order management</span></header>
      <AdminOrderList />
    </main>
  );
}
