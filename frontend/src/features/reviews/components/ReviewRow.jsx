import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Icon } from '../../../components/ui/Icon';
import { Modal } from '../../../components/ui/Modal';
import { StarRating } from './Rating';
import { StatusPill } from './StatusPill';

export function ReviewRow({ review, image, moderate, onModerated }) {
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const id = useId();
  async function submit(event) {
    event.preventDefault();
    setError('');
    try {
      await moderate.mutateAsync({ id: review.id, hidden: !review.hidden, reason: reason.trim() });
      setConfirming(false);
      onModerated(review);
    } catch (failure) { setError(failure.message); }
  }
  return <article className={`admin-review-row${review.hidden ? ' is-hidden' : ''}`} aria-label={`Review by ${review.author}`}>
    {image && <img className="admin-review-thumbnail" src={image.url} alt="" width="48" height="48" loading="lazy" />}
    <div className="admin-review-content">
      <Link className="admin-review-product" to={`/admin/products/${review.productId}/edit`}>{review.productName}</Link>
      <div className="admin-review-meta"><StarRating rating={review.rating} /><time dateTime={review.createdAt}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(review.createdAt))}</time></div>
      {review.title && <h3>{review.title}</h3>}
      <p id={`${id}-body`} className={`review-body${expanded ? '' : ' is-clamped'}`}>{review.body}</p>
      <Button variant="text" className="admin-review-expand" aria-expanded={expanded} aria-controls={`${id}-body`} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</Button>
      <div className="admin-review-byline"><span className="review-avatar" aria-hidden="true">{review.author.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('')}</span><span>{review.author}</span><span className="review-verified"><Icon name="check" />Verified purchase</span></div>
    </div>
    <div className="admin-review-actions"><StatusPill hidden={review.hidden} /><Button variant="ghost" size="sm" disabled={moderate.isPending} onClick={() => { setReason(''); setError(''); setConfirming(true); }}><Icon name={review.hidden ? 'eye' : 'eye-off'} />{review.hidden ? 'Unhide' : 'Hide'}</Button></div>
    <Modal open={confirming} label={review.hidden ? 'Unhide this review?' : 'Hide this review?'} describedBy={`${id}-description`} onClose={() => setConfirming(false)} dismissible={!moderate.isPending} className="review-dialog admin-review-confirm">
      <form className="review-form" onSubmit={submit}>
        <h2>{review.hidden ? 'Unhide this review?' : 'Hide this review?'}</h2>
        <p id={`${id}-description`}>{review.hidden ? 'It will appear publicly and count toward the product rating.' : 'It will no longer appear publicly or count toward the product rating.'}</p>
        <label htmlFor={`${id}-reason`}>Reason</label><textarea id={`${id}-reason`} required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        {error && <p role="alert">{error}</p>}
        <div className="review-actions"><Button disabled={moderate.isPending} onClick={() => setConfirming(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={!reason.trim()} loading={moderate.isPending}>{review.hidden ? 'Unhide' : 'Hide'}</Button></div>
      </form>
    </Modal>
  </article>;
}
