import { Button } from '../../../components/ui/Button';
import { Link } from 'react-router-dom';

export function CheckoutAvailability({ preview, hasUnavailableItems }) {
  const error = preview.error;
  const stockError = error?.status === 409 && error.details?.unavailableItems?.length > 0;
  if (hasUnavailableItems || stockError) return <div className="checkout-availability-error" role="alert">
    <div><strong>Some items need your attention</strong><p>Review the highlighted items and update your cart to continue.</p></div>
    <Link to="/cart">Update cart</Link>
  </div>;
  if (error) return <div className="checkout-availability-error" role="alert">
    <p>{error.status >= 500 ? 'We couldn’t check availability. Please try again.' : error.message}</p>
    <Button variant="text" onClick={() => preview.refetch()} loading={preview.isFetching}>Retry</Button>
  </div>;
  if (preview.isFetching) return <p className="checkout-availability-status" role="status">Checking current availability…</p>;
  return null;
}
