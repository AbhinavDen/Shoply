import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { Stars } from './Rating';
import { ReviewEditor } from './ReviewEditor';
import { useReviewMutation } from '../hooks/useReviews';
import { Icon } from '../../../components/ui/Icon';
export function ReviewItem({ review, manage = false, admin = false }) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [moderating, setModerating] = useState(false);
  const [reason, setReason] = useState('');
  const remove = useReviewMutation('delete');
  const moderate = useReviewMutation('moderate');
  const date = <time dateTime={review.createdAt}>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(review.createdAt))}</time>;
  const verified = <span className="review-verified"><Icon name="check" />Verified purchase</span>;
  return <article className={`review-item${manage ? ' review-owned' : ''}`}>
    {manage ? <header className="review-owned-header">
      <span className="review-owned-product-icon" aria-hidden="true"><Icon name="products" /></span>
      <div className="review-owned-product"><h2><Link to={`/products/${review.productId}#reviews`}>{review.productName}<Icon name="back" /></Link></h2>
        <div className="review-owned-rating"><Stars rating={review.rating} /><span>{review.rating}/5</span>{verified}</div>
      </div>
      <div className="review-owned-date"><span>Published</span>{date}</div>
    </header> : <>
    {admin && <Link className="review-product-name" to={`/products/${review.productId}#reviews`}>{review.productName}</Link>}
    <header className="review-item-header"><span className="review-avatar" aria-hidden="true">{review.author.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('')}</span>
      <div className="review-author"><span>{review.author}</span><span className="review-verified"><Icon name="check" />Verified purchase</span></div>
      {date}
    </header>
    <div className="review-item-meta"><Stars rating={review.rating} /></div></>}
    {review.title && <h3>{review.title}</h3>}<p className="review-body">{review.body}</p>
    {review.hidden && <p className="review-note">Hidden · {review.moderationReason}</p>}
    {manage && <div className="review-actions review-owned-actions"><Button onClick={() => setEditing(true)}><Icon name="review" />Edit review</Button><Button className="review-delete-button" onClick={() => { remove.reset(); setRemoving(true); }}><Icon name="trash" />Delete review</Button></div>}
    {admin && <Button onClick={() => { moderate.reset(); setReason(''); setModerating(true); }}>{review.hidden ? 'Restore review' : 'Hide review'}</Button>}
    {editing && <ReviewEditor productId={review.productId} productName={review.productName} review={review} onClose={() => setEditing(false)} />}
    <Modal open={removing} label="Delete your review" onClose={() => setRemoving(false)} dismissible={!remove.isPending} className="review-dialog">
      <h2>Delete your review?</h2><p>Your rating and review will be removed from this product.</p>
      {remove.error && <p role="alert">{remove.error.message}</p>}
      <div className="review-actions"><Button disabled={remove.isPending} onClick={() => setRemoving(false)}>Cancel</Button><Button loading={remove.isPending} onClick={async () => { try { await remove.mutateAsync(review.id); setRemoving(false); } catch { /* Keep error visible. */ } }}>Delete review</Button></div>
    </Modal>
    <Modal open={moderating} label="Moderate review" onClose={() => setModerating(false)} dismissible={!moderate.isPending} className="review-dialog">
      <form className="review-form" onSubmit={async (e) => { e.preventDefault(); try { await moderate.mutateAsync({ id: review.id, hidden: !review.hidden, reason: reason.trim() }); setModerating(false); } catch { /* Keep error visible. */ } }}>
        <h2>{review.hidden ? 'Restore review' : 'Hide review'}</h2><label htmlFor={`reason-${review.id}`}>Reason</label><textarea id={`reason-${review.id}`} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
        {moderate.error && <p role="alert">{moderate.error.message}</p>}<Button type="submit" loading={moderate.isPending}>Save moderation</Button>
      </form>
    </Modal>
  </article>;
}
