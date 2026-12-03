import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { useReviewList, useReviewMutation } from '../hooks/useReviews';
import { ReviewRow } from './ReviewRow';
import { ReviewSummary } from './ReviewSummary';
import { ReviewPagination } from './ProductReviews';
import '../styles/admin-reviews.css';

export function AdminReviews({ product }) {
  const infoId = useId();
  const [params, setParams] = useSearchParams();
  const [productPage, setProductPage] = useState(1);
  const [notice, setNotice] = useState(null);
  const [undoError, setUndoError] = useState('');
  const undoButton = useRef(null);
  useEffect(() => {
    // A status filter can remove the row that opened the confirmation.
    if (notice && document.activeElement === document.body) undoButton.current?.focus();
  }, [notice]);
  const requestedPage = Number(params.get('page'));
  const page = product ? productPage : Number.isInteger(requestedPage) && requestedPage > 0 && requestedPage <= 10000 ? requestedPage : 1;
  const q = product ? '' : params.get('q') || '';
  const productId = product?.id || params.get('product') || '';
  const rating = product ? '' : params.get('rating') || '';
  const status = product ? '' : params.get('status') || '';
  const requestedSort = product ? 'newest' : params.get('sort');
  const sort = ['highest', 'lowest', 'oldest'].includes(requestedSort) ? requestedSort : 'newest';
  const query = useReviewList(page, true, sort === 'oldest' ? 'newest' : sort);
  const moderate = useReviewMutation('moderate');
  const items = query.data?.items || [];
  const pagination = query.data?.pagination;
  const partial = Boolean(pagination && (pagination.total > items.length || page > 1));
  const scoped = items.filter((review) => !productId || review.productId === productId);
  const visible = scoped.filter((review) => !review.hidden);
  const hiddenCount = scoped.length - visible.length;
  const average = visible.length ? visible.reduce((sum, review) => sum + review.rating, 0) / visible.length : null;
  const productSummary = product?.reviewSummary;
  const filtered = Boolean(q || (!product && productId) || rating || status);
  const needle = q.trim().toLocaleLowerCase();
  const matching = scoped.filter((review) => (!needle || [review.author, review.productName, review.title, review.body].some((value) => value?.toLocaleLowerCase().includes(needle)))
    && (!rating || String(review.rating) === rating) && (!status || (status === 'hidden' ? review.hidden : !review.hidden)));
  if (sort === 'oldest' && !partial) matching.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const products = new Map(items.map((review) => [review.productId, review.productName]));
  if (productId && !products.has(productId)) products.set(productId, product?.name || `Product ${productId}`);

  function update(key, value) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value); else next.delete(key);
      if (key === 'sort') next.delete('page');
      return next;
    }, { replace: true });
  }
  function clear() {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const key of ['q', 'product', 'rating', 'status']) next.delete(key);
      return next;
    }, { replace: true });
  }
  function onModerated(review) { setUndoError(''); setNotice(review); }
  async function undo() {
    setUndoError('');
    try {
      await moderate.mutateAsync({ id: notice.id, hidden: Boolean(notice.hidden), reason: notice.moderationReason || 'Undo moderation' });
      setNotice(null);
    } catch (error) { setUndoError(error.message); }
  }

  return <section className={`admin-reviews${product ? ' admin-product-reviews' : ''}`} aria-label={product ? 'Product reviews' : 'Reviews'}>
    <header className="admin-reviews-heading"><div>{product ? <h2>Reviews</h2> : <h1>Reviews</h1>}
      {query.data && (productSummary ? <p>{productSummary.count} visible {productSummary.count === 1 ? 'review' : 'reviews'} · {productSummary.average == null ? 'No visible ratings' : `${productSummary.average.toFixed(1)} average`} · {hiddenCount} hidden{partial ? ' on this page' : ''}</p>
        : <p>{scoped.length} {scoped.length === 1 ? 'review' : 'reviews'} · {hiddenCount} hidden · {average === null ? 'No visible ratings' : `${average.toFixed(1)} average`}{partial ? ' on this page' : ''}</p>)}
    </div><span className="admin-review-info"><button type="button" aria-label="About public ratings" aria-describedby={infoId}><Icon name="info" /></button><span role="tooltip" id={infoId}>Hidden reviews are excluded from public ratings. Averages and rating breakdowns use visible reviews.</span></span>
      {product && <Link to={`/admin/reviews?product=${encodeURIComponent(product.id)}`}>View all in Reviews</Link>}
    </header>
    {!product && <div className="admin-reviews-toolbar" aria-label="Review filters">
      <label className="admin-review-search">Search<input className="ui-input" type="search" value={q} placeholder="Reviewer, product or review text" onChange={(event) => update('q', event.target.value)} /></label>
      <label>Product<select className="ui-select" value={productId} onChange={(event) => update('product', event.target.value)}><option value="">All products</option>{[...products].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Rating<select className="ui-select" value={rating} onChange={(event) => update('rating', event.target.value)}><option value="">All</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <label>Status<select className="ui-select" value={status} onChange={(event) => update('status', event.target.value)}><option value="">All</option><option value="visible">Visible</option><option value="hidden">Hidden</option></select></label>
      <label>Sort<select className="ui-select" value={sort === 'oldest' && partial ? 'newest' : sort} onChange={(event) => update('sort', event.target.value)}><option value="newest">Newest</option>{!partial && <option value="oldest">Oldest</option>}<option value="lowest">Lowest rating</option><option value="highest">Highest rating</option></select></label>
      {filtered && <Button variant="ghost" onClick={clear}>Clear</Button>}
    </div>}
    {partial && <p className="admin-review-limit">Filters, product choices and summaries apply to the {items.length} loaded reviews on page {page} of {pagination.totalPages} ({pagination.total} reviews across the store). Browse other pages to see more.</p>}
    {notice && <div className="admin-review-toast"><span role="status">Review {notice.hidden ? 'unhidden' : 'hidden'}.</span><Button ref={undoButton} variant="text" loading={moderate.isPending} onClick={undo}>Undo</Button><Button variant="ghost" aria-label="Dismiss review notification" disabled={moderate.isPending} onClick={() => setNotice(null)}><Icon name="close" /></Button></div>}
    {undoError && <p role="alert">{undoError}</p>}
    {query.isPending ? <div role="status" aria-label="Loading reviews" className="admin-reviews-list">{[1, 2, 3].map((n) => <div key={n} className="admin-review-skeleton" aria-hidden="true"><span /><span /><span /></div>)}</div>
      : query.isError ? <div role="alert"><p>{query.error.message}</p><Button onClick={() => query.refetch()}>Retry reviews</Button></div> : <>
        {product && (scoped.length > 0 || productSummary?.count > 0) && <ReviewSummary summary={productSummary || { count: visible.length, average }} reviews={visible} />}
        {matching.length ? <div className="admin-reviews-list">{matching.map((review) => <ReviewRow key={review.id} review={review} image={product?.images?.[0]} moderate={moderate} onModerated={onModerated} />)}</div>
          : <div className="reviews-empty"><h3>{pagination.total === 0 ? 'No reviews yet' : product ? partial ? 'No reviews for this product on this page' : 'No reviews yet' : filtered ? 'No reviews match your filters' : 'No reviews on this page'}</h3>{filtered && !product && <Button onClick={clear}>Clear filters</Button>}</div>}
        <ReviewPagination pagination={pagination} setPage={product ? setProductPage : (next) => update('page', String(next))} />
      </>}
  </section>;
}
