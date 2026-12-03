import '../styles/reviews.css';
export function StarRating({ rating }) {
  return <span className="review-stars" role="img" aria-label={`Rated ${rating} out of 5`}>
    <span aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <span className={n <= Math.round(rating) ? 'filled' : ''} key={n}>★</span>)}</span>
  </span>;
}
export const Stars = StarRating;
export function Rating({ summary, showCountLabel = false }) {
  if (!summary?.count) return <span className="review-rating review-rating-empty">No reviews yet</span>;
  return <span className="review-rating"><Stars rating={summary.average} /><strong>{summary.average.toFixed(1)}</strong><span>{showCountLabel ? `· ${summary.count} ${summary.count === 1 ? 'review' : 'reviews'}` : `(${summary.count})`}</span></span>;
}
