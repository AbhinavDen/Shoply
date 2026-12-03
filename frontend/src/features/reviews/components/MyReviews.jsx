import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { useReviewList } from '../hooks/useReviews';
import { ReviewItem } from './ReviewItem';
import { ReviewPagination } from './ProductReviews';
import '../styles/reviews.css';
export function MyReviews({ admin = false }) {
  const [page, setPage] = useState(1);
  const query = useReviewList(page, admin);
  return <div className={`my-reviews${admin ? '' : ' my-reviews-account'}`}><header className="my-reviews-heading"><div><h1>{admin ? 'Reviews' : 'My reviews'}</h1><p>{admin ? 'Moderate customer feedback. Hidden reviews are excluded from public ratings.' : 'Manage the reviews you’ve shared.'}</p></div>
    {!admin && query.data && <span className="my-reviews-count">{query.data.pagination.total} {query.data.pagination.total === 1 ? 'review' : 'reviews'}</span>}
  </header>
    {query.isPending ? <p role="status">Loading reviews…</p> : query.isError ? <div role="alert"><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Retry reviews</Button></div> : <>
      {!query.data.items.length && <div className="reviews-empty"><h2>{page > 1 ? 'No reviews on this page' : admin ? 'No customer reviews yet' : 'You haven’t written any reviews yet'}</h2><p>Reviews become available after an order is delivered.</p><Link to="/account/orders">View your orders</Link>{page > 1 && <Button onClick={() => setPage(page - 1)}>Previous page</Button>}</div>}
      {query.data.items.map((review) => <ReviewItem key={review.id} review={review} manage={!admin} admin={admin} />)}
      <ReviewPagination pagination={query.data.pagination} setPage={setPage} />
    </>}
  </div>;
}
