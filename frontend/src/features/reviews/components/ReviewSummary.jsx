import { Stars } from './Rating';

export function ReviewSummary({ summary, reviews }) {
  const counts = [5, 4, 3, 2, 1].map((rating) => ({
    rating,
    count: reviews.filter((review) => review.rating === rating).length,
  }));
  const pageOnly = reviews.length < summary.count;

  return <div className="reviews-summary" aria-label="Rating summary">
    <div className="reviews-score">
      <div><strong>{summary.average == null ? '—' : summary.average.toFixed(1)}</strong><span>out of 5</span></div>
      {summary.average != null && <Stars rating={summary.average} />}
      <span>{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</span>
    </div>
    <div className="reviews-distribution">
      <p>{pageOnly ? 'Ratings on this page' : 'Rating breakdown'}</p>
      <ul aria-label={pageOnly ? 'Ratings on this page' : 'Rating breakdown'}>
        {counts.map(({ rating, count }) => <li key={rating}>
          <span>{rating} <span aria-hidden="true">★</span></span>
          <meter min={0} max={Math.max(1, reviews.length)} value={count} aria-label={`${rating} stars: ${count} ${count === 1 ? 'review' : 'reviews'}`} />
          <span>{count}</span>
        </li>)}
      </ul>
    </div>
  </div>;
}
