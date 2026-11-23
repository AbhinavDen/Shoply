import { Link } from 'react-router-dom';
import { Icon } from '../../../components/ui/Icon';

export function CheckoutHeader({ title = 'Checkout' }) {
  return <header className="checkout-header"><div className="checkout-header-inner">
    <Link className="checkout-brand" to="/" aria-label="Shoply home">shoply<span>.</span></Link>
    <h1><Icon name="lock" />{title}</h1>
    <Link className="checkout-back" to="/products">Continue shopping <Icon name="bag" /></Link>
  </div></header>;
}
