import { AdminProductList } from "../../features/admin";
import { Link } from "react-router-dom";
import { Icon } from "../../components/ui/Icon";
import { AdminPageHeader } from "../../components/layout/admin/AdminPageHeader";

export default function AdminProductsPage() {
  return (
    <main className="admin-products">
      <AdminPageHeader title="Products" description="Browse your catalog, check stock, and add something new." actions={
        <Link className="button primary" to="/admin/products/new">
          <Icon name="plus" />
          Create product
        </Link>
      } />
      <AdminProductList />
    </main>
  );
}
