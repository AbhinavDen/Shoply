import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { MainLayout } from "../components/layout/storefront/MainLayout";
import { AdminLayout } from "../components/layout/admin/AdminLayout";
import { RequireAdmin, RequireAuth } from "../features/auth";
import HomePage from "../pages/HomePage";
import { AccountLayout } from "../features/account";
import ProfilePage from "../pages/account/ProfilePage";
import SecurityPage from '../pages/account/SecurityPage';
import AddressesPage from "../pages/account/AddressesPage";
import PaymentMethodsPage from "../pages/account/PaymentMethodsPage";
import OrdersPage from "../pages/account/OrdersPage";
import OrderCancelledPage from '../pages/account/OrderCancelledPage';
import TrackOrderPage from '../pages/account/TrackOrderPage';
import NotFoundPage from "../pages/NotFoundPage";

const AuthPage = lazy(() => import("../pages/AuthPage"));
const MyReviewsPage = lazy(() => import('../pages/account/MyReviewsPage'));
const AdminReviewsPage = lazy(() => import('../pages/admin/AdminReviewsPage'));
const AdminUsersPage = lazy(() => import('../pages/admin/AdminUsersPage'));
const AdminUserDetailsPage = lazy(() => import('../pages/admin/AdminUserDetailsPage'));
const PasswordRecoveryPage = lazy(() => import('../pages/PasswordRecoveryPage'));
const VerifyEmailPage = lazy(() => import('../pages/VerifyEmailPage'));
const ProductsPage = lazy(() => import("../pages/ProductsPage"));
const CartPage = lazy(() => import("../pages/CartPage"));
const CheckoutPage = lazy(() => import('../pages/CheckoutPage'));
const OrderSuccessPage = lazy(() => import('../pages/OrderSuccessPage'));
const ProductDetailsPage = lazy(() => import("../pages/ProductDetailsPage"));
const AdminDashboardPage = lazy(
  () => import("../pages/admin/AdminDashboardPage"),
);
const AdminDemoPage = lazy(() => import("../pages/admin/AdminDemoPage"));
const AdminProductsPage = lazy(
  () => import("../pages/admin/AdminProductsPage"),
);
const AdminOrdersPage = lazy(
  () => import("../pages/admin/AdminOrdersPage"),
);
const AdminOrderDetailsPage = lazy(
  () => import("../pages/admin/AdminOrderDetailsPage"),
);
const AdminProductEditorPage = lazy(
  () => import("../pages/admin/AdminProductEditorPage"),
);

export function AppRoutes({ loadingFallback }) {
  return (
    <Routes>
      <Route path="/checkout" element={<RequireAuth><Suspense fallback={loadingFallback}><CheckoutPage /></Suspense></RequireAuth>} />
      <Route path="/checkout/success/:orderId" element={<RequireAuth><Suspense fallback={loadingFallback}><OrderSuccessPage /></Suspense></RequireAuth>} />
      <Route
        path="/"
        element={<MainLayout loadingFallback={loadingFallback} />}
      >
        <Route index element={<HomePage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="products/:id" element={<ProductDetailsPage />} />
        <Route path="cart" element={<RequireAuth><CartPage /></RequireAuth>} />
        <Route path="login" element={<AuthPage mode="login" />} />
        <Route path="signup" element={<AuthPage mode="register" />} />
        <Route path="forgot-password" element={<PasswordRecoveryPage mode="forgot" />} />
        <Route path="reset-password" element={<PasswordRecoveryPage mode="reset" />} />
        <Route path="verify-email" element={<VerifyEmailPage />} />

        <Route
          path="account"
          element={
            <RequireAuth>
              <AccountLayout />
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="profile" replace />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="security" element={<SecurityPage />} />
          <Route path="addresses" element={<AddressesPage />} />
          <Route path="payment-methods" element={<PaymentMethodsPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="reviews" element={<MyReviewsPage />} />
          <Route path="orders/:orderId/cancelled" element={<OrderCancelledPage />} />
          <Route path="orders/:orderId/track" element={<TrackOrderPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Route>

      <Route path="/admin-demo" element={<Suspense fallback={loadingFallback}><AdminDemoPage /></Suspense>} />
      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AdminLayout loadingFallback={loadingFallback} />
          </RequireAdmin>
        }
      >
        <Route index element={<AdminDashboardPage />} />
        <Route path="users" element={<AdminUsersPage />} />
        <Route path="users/:userId" element={<AdminUserDetailsPage />} />
        <Route path="orders" element={<AdminOrdersPage />} />
        <Route path="reviews" element={<AdminReviewsPage />} />
        <Route path="orders/:orderId" element={<AdminOrderDetailsPage />} />
        <Route path="products" element={<AdminProductsPage />} />
        <Route path="products/new" element={<AdminProductEditorPage />} />
        <Route path="products/:id/edit" element={<AdminProductEditorPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
