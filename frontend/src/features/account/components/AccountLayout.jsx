import { Outlet, useLocation } from 'react-router-dom';
import { Breadcrumbs } from '../../../components/ui/Breadcrumbs';
import { AccountSidebar } from './AccountSidebar';
import '../styles/account.css';

const titles = { profile: 'Profile', security: 'Security', addresses: 'Addresses', 'payment-methods': 'Payment methods', orders: 'Orders', reviews: 'My reviews' };

export function AccountLayout() {
  const { pathname } = useLocation();
  const title = titles[pathname.split('/').filter(Boolean).at(-1)];
  const isTracking = /^\/account\/orders\/[^/]+\/track\/?$/.test(pathname);
  const sectionCrumbs = isTracking
    ? [{ label: 'Orders', to: '/account/orders' }, { label: 'Track order' }]
    : title ? [{ label: title }] : [];
  return <main className="account-area container">
    <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Account', to: '/account' }, ...sectionCrumbs]} />
    <div className="account-columns">
      <aside><p className="account-nav-title">My account</p><AccountSidebar /></aside>
      <div className="account-content">{title === 'Profile' || isTracking ? <Outlet /> : <section className="account-panel"><Outlet /></section>}</div>
    </div>
  </main>;
}
