import { useEffect, useState } from 'react';
import { Send, ShieldCheck, Star } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api, ApiProblemError } from '../services/api-client';
import type { ProductReview } from '../types';

export function ProductReviews({ productId }: { productId: number }) {
  const { user, navigate, refreshCatalog, pushToast, date, t } = useStore();
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [average, setAverage] = useState(0);
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadReviews = async () => {
    try {
      const result = await api.getProductReviews(productId);
      setReviews(result.reviews);
      setReviewCount(result.count);
      setAverage(result.average);
    } catch {
      setReviews([]);
      setReviewCount(0);
      setAverage(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    api.getProductReviews(productId).then((result) => {
      if (!active) return;
      setReviews(result.reviews);
      setReviewCount(result.count);
      setAverage(result.average);
    }).catch(() => {
      if (!active) return;
      setReviews([]);
      setReviewCount(0);
      setAverage(0);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productId]);

  const submitReview = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) {
      navigate('account');
      return;
    }
    if (body.trim().length < 10) {
      pushToast(t('Write at least 10 characters in your review.'), 'warning');
      return;
    }
    setSaving(true);
    try {
      await api.submitProductReview(productId, { rating, body: body.trim() });
      setBody('');
      await loadReviews();
      await refreshCatalog();
      pushToast(t('Your verified purchase review is published.'), 'success');
    } catch (error) {
      pushToast(error instanceof ApiProblemError ? error.detail : t('Could not save your review. Please try again.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="product-reviews">
      <div className="product-reviews-heading">
        <div>
          <span className="eyebrow">{t('CUSTOMER FEEDBACK')}</span>
          <h2>{t('Verified reviews')}</h2>
          <p>{reviewCount ? `${average.toFixed(1)} / 5 · ${reviewCount} ${t('verified reviews')}` : t('Reviews are available after an admin confirms an order containing this product.')}</p>
        </div>
        <ShieldCheck className="reviews-shield" aria-hidden="true" />
      </div>

      <div className="product-reviews-layout">
        <div className="product-review-list">
          {loading ? (
            <p className="reviews-empty">{t('Loading reviews...')}</p>
          ) : reviews.length ? reviews.map((review) => (
            <article className="product-review" key={review.id}>
              <div className="product-review-head">
                <strong>{review.customer_name}</strong>
                <span className="verified-purchase"><ShieldCheck className="w-3.5 h-3.5" /> {t('Verified purchase')}</span>
                <time>{date(review.created_at)}</time>
              </div>
              <div className="review-stars" aria-label={`${review.rating} ${t('out of 5 stars')}`}>
                {Array.from({ length: 5 }, (_, index) => <Star key={index} className={index < review.rating ? 'is-filled' : ''} />)}
              </div>
              <p>{review.body}</p>
            </article>
          )) : (
            <div className="reviews-empty">
              <Star />
              <b>{t('No verified reviews yet')}</b>
              <span>{t('Once an admin confirms an order containing this product, the customer can leave a review.')}</span>
            </div>
          )}
        </div>

        <form className="review-form" onSubmit={submitReview}>
          <h3>{t('Share your experience')}</h3>
          <p>{t('You can leave a review after an admin confirms an order containing this product.')}</p>
          <div className="review-rating-picker" role="radiogroup" aria-label={t('Your rating')}>
            {Array.from({ length: 5 }, (_, index) => {
              const value = index + 1;
              return (
                <button key={value} type="button" role="radio" aria-checked={rating === value} aria-label={`${value} ${t('stars')}`} onClick={() => setRating(value)}>
                  <Star className={value <= rating ? 'is-filled' : ''} />
                </button>
              );
            })}
          </div>
          <textarea value={body} onChange={(event) => setBody(event.target.value)} minLength={10} maxLength={1200} rows={5} placeholder={t('What should other customers know?')} required />
          {user ? (
            <button className="primary-button" type="submit" disabled={saving}>
              <Send className="w-3.5 h-3.5" /> {saving ? t('Publishing...') : t('Submit review')}
            </button>
          ) : (
            <button className="primary-button" type="button" onClick={() => navigate('account')}>
              {t('Sign in to review')}
            </button>
          )}
        </form>
      </div>
    </section>
  );
}
