import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth';
import { Button } from '../../../components/ui/Button';
import { useReviews, useEligibility } from '../hooks/useReviews';
import { Rating } from './Rating';
import { ReviewItem } from './ReviewItem';
import { ReviewEditor } from './ReviewEditor';
import { ReviewSummary } from './ReviewSummary';
import { Icon } from '../../../components/ui/Icon';

export function ReviewPagination({ pagination, setPage }) {
  if (pagination.totalPages <= 1 && pagination.page <= 1) return null;
  return <nav className="review-pagination" aria-label="Review pages"><Button disabled={pagination.page <= 1} onClick={() => setPage(pagination.page - 1)}>Previous</Button><span>Page {pagination.page} of {Math.max(pagination.page, pagination.totalPages)}</span><Button disabled={pagination.page >= pagination.totalPages} onClick={() => setPage(pagination.page + 1)}>Next</Button></nav>;
}
export function ProductReviews({ product }) {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('newest');
  const [editing, setEditing] = useState(() => params.get('review') === 'write');
  const { data: user } = useAuth();
  const query = useReviews(product.id, { page, sort });
  const eligibility = useEligibility(product.id);
  const summary = query.data?.summary || product.reviewSummary;
  const hasReviews = Boolean(summary?.count);
  const reviewAction = user && eligibility.data && (eligibility.data.eligible || eligibility.data.review)
    ? <Button className="review-write-button" onClick={() => setEditing(true)}>{eligibility.data.review ? 'Edit your review' : 'Write a review'}</Button>
    : null;
  function closeEditor() {
    setEditing(false);
    if (params.has('review')) setParams((previous) => { const next = new URLSearchParams(previous); next.delete('review'); return next; }, { replace: true });
  }
  return <section id="reviews" className="product-reviews" aria-labelledby="reviews-heading">
    <header className="reviews-heading"><div><h2 id="reviews-heading">Customer reviews</h2>{hasReviews && <Rating summary={summary} showCountLabel />}</div>
      {(hasReviews || query.isPending || query.isError) && reviewAction}
    </header>
    <div className={`reviews-layout${hasReviews ? '' : ' reviews-layout-empty'}`}><aside className="reviews-context"><Icon name="info" /><div><h3>From people who bought it</h3><p>Reviews from customers with a delivered purchase.</p>
      {!user ? <Link className="reviews-manage-link" to="/login">Sign in to review a purchase<Icon name="back" /></Link> : eligibility.isError ? <><p role="alert">Could not check your review eligibility.</p><Button onClick={() => eligibility.refetch()}>Retry eligibility</Button></> : eligibility.isPending ? <p role="status">Checking your purchases…</p> : !eligibility.data?.eligible && !eligibility.data?.review ? <p>You can write a review after your purchase is delivered.</p> : <Link className="reviews-manage-link" to="/account/reviews">Manage your reviews<Icon name="back" /></Link>}
    </div></aside><div className="reviews-main">
      {hasReviews && query.data && <ReviewSummary summary={summary} reviews={query.data.items} />}
      {hasReviews && <div className="reviews-toolbar"><span>{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</span><label>Sort by <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}><option value="newest">Most recent</option><option value="highest">Highest rating</option><option value="lowest">Lowest rating</option></select></label></div>}
      {query.isPending ? <p role="status">Loading reviews…</p> : query.isError ? <div role="alert"><p>We couldn’t load reviews.</p><Button onClick={() => query.refetch()}>Retry reviews</Button></div> : <>
        {!query.data.items.length && <div className="reviews-empty reviews-empty-card"><span className="reviews-empty-icon" aria-hidden="true">☆</span><h3>No reviews yet</h3><p>Have this product? Share your experience after delivery.</p>{reviewAction}</div>}
        {query.data.items.map((review) => <ReviewItem key={review.id} review={review} />)}
        <ReviewPagination pagination={query.data.pagination} setPage={setPage} />
      </>}
    </div></div>
    {editing && user && eligibility.data && (eligibility.data.eligible || eligibility.data.review) && <ReviewEditor productId={product.id} productName={product.name} review={eligibility.data.review} onClose={closeEditor} />}
  </section>;
}
