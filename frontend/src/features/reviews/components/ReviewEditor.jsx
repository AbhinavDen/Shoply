import { useId, useState } from 'react';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useReviewMutation } from '../hooks/useReviews';

export function ReviewEditor({ productId, review, productName, onClose }) {
  const prefix = useId();
  const [rating, setRating] = useState(review?.rating || 0);
  const [title, setTitle] = useState(review?.title || '');
  const [body, setBody] = useState(review?.body || '');
  const save = useReviewMutation('save');
  async function submit(event) {
    event.preventDefault();
    if (save.isPending) return;
    try { await save.mutateAsync({ productId, reviewId: review?.id, input: { rating, title: title.trim(), body: body.trim() } }); onClose(); }
    catch { /* The form retains the draft and displays the server error. */ }
  }
  return <Modal open onClose={onClose} dismissible={!save.isPending} label={review ? 'Edit your review' : 'Write a review'} className="review-dialog">
    <form className="review-form" onSubmit={submit}>
      <header><h2>{review ? 'Edit your review' : 'Write a review'}</h2><p>{productName}</p></header>
      <fieldset disabled={save.isPending}><legend>Your rating</legend><div className="review-rating-input">
        {[1,2,3,4,5].map((value) => <label key={value} className={value <= rating ? 'selected' : ''}>
          <input type="radio" name={`${prefix}-rating`} value={value} checked={value === rating} required onChange={() => setRating(value)} aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`} /><span aria-hidden="true">★</span>
        </label>)}
      </div></fieldset>
      <label htmlFor={`${prefix}-title`}>Title <span>(optional)</span></label>
      <input id={`${prefix}-title`} className="ui-input" maxLength={120} value={title} disabled={save.isPending} onChange={(e) => setTitle(e.target.value)} />
      <label htmlFor={`${prefix}-body`}>Your review</label>
      <textarea id={`${prefix}-body`} required minLength={10} maxLength={3000} rows={5} value={body} disabled={save.isPending} onChange={(e) => setBody(e.target.value)} aria-describedby={`${prefix}-help`} />
      <p id={`${prefix}-help`} className="review-note">Share what worked and what could be better. At least 10 characters; please leave out personal details.</p>
      {review?.hidden && <p className="review-note">This review is hidden. Editing does not restore its publication.</p>}
      {save.error && <p role="alert">{save.error.message} {Object.values(save.error.fields || {}).join(' ')}</p>}
      <div className="review-actions"><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={save.isPending}>{review ? 'Save changes' : 'Publish review'}</Button></div>
    </form>
  </Modal>;
}
