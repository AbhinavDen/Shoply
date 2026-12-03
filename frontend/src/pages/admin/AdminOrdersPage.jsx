import { AdminOrderList } from '../../features/admin';
import { AdminPageHeader } from '../../components/layout/admin/AdminPageHeader';

export default function AdminOrdersPage() {
  return (
    <main className="admin-orders">
      <AdminPageHeader title="Orders" description="A clear view of every order, from checkout to delivery." />
      <AdminOrderList />
    </main>
  );
}
