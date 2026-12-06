'use client';

import { useId, useState } from 'react';
import { storeFetch } from '@/components/store/store-api.js';
import './product-reviews.css';

function Stars({ value }) {
  return (
    <span className="review-stars" role="img" aria-label={`${value} out of 5 stars`}>
      {'★'.repeat(Math.round(value))}{'☆'.repeat(5 - Math.round(value))}
    </span>
  );
}

export default function ProductReviews({ productId, initial, eligibility }) {
  const headingId = useId();
  const [data, setData] = useState(initial);
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [posted, setPosted] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await storeFetch('session');
      setData(await storeFetch('reviews', {
        product_id: productId,
        display_name: fields.get('display_name'),
        comment: fields.get('comment'),
        rating,
      }));
      setPosted(true);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function showMore() {
    setBusy(true);
    setError('');
    try {
      const page = await storeFetch(`reviews?product_id=${productId}&before=${data.next}`);
      setData({ ...data, reviews: [...data.reviews, ...page.reviews], next: page.next });
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="customer-reviews" className="product-reviews" aria-labelledby={headingId}>
      <h2 id={headingId}>Customer reviews</h2>
      <p className="review-summary">
        {data.count
          ? <><Stars value={Number(data.average.toFixed(1))} /> <strong>{data.average.toFixed(1)} / 5</strong> · {data.count} {data.count === 1 ? 'review' : 'reviews'}</>
          : 'No reviews yet'}
      </p>
      {eligibility === 'purchase_required' && <p>Only customers who have received this product can review it. If you checked out as a guest, use the original checkout browser.</p>}
      {eligibility === 'reviewed' && !posted && <p>You’ve already reviewed this product.</p>}
      {eligibility === 'eligible' && !posted && (
        <form className="review-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend>Your rating</legend>
            <div className="review-rating-options">
              {[1, 2, 3, 4, 5].map(value => (
                <label key={value} data-selected={value <= rating}>
                  <input type="radio" name="rating" value={value} checked={rating === value} required
                    aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`} onChange={() => setRating(value)} />
                  <span aria-hidden="true">{value <= rating ? '★' : '☆'}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label>Display name<input name="display_name" required maxLength={60} disabled={busy} /></label>
          <label>Comment<textarea name="comment" required maxLength={1000} rows={3} disabled={busy} /></label>
          <button type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Post review'}</button>
        </form>
      )}
      {posted && <p role="status">Thanks for your review.</p>}
      {error && <p className="review-error" role="alert">{error}</p>}
      {data.reviews.length > 0 && (
        <ul className="review-list">
          {data.reviews.map(review => (
            <li key={review.id}>
              <div className="review-byline">
                <strong>{review.display_name}</strong>
                <Stars value={review.rating} />
                {review.verified && <small>Verified purchase</small>}
              </div>
              <p>{review.comment}</p>
            </li>
          ))}
        </ul>
      )}
      {data.next && <button type="button" disabled={busy} onClick={showMore}>Show more reviews</button>}
    </section>
  );
}
