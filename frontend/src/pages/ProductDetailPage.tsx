import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Check, ExternalLink, Loader2, Plus } from 'lucide-react';
import { ProductReviews } from '../components/ProductReviews';
import type { Product } from '../types';
import { useStore } from '../context/StoreContext';
import { SmartImage } from '../components/SmartImage';

export function ProductDetailPage({ product }: { product: Product }) {
  const {
    closeProductDetail,
    addToCart,
    cart,
    busyProductIds,
    degradedReadOnly,
    money,
    t,
  } = useStore();
  const [activeImage, setActiveImage] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const detailImages = useMemo(() => {
    const gallery = Array.isArray(product.images)
      ? product.images.filter(
          (image): image is string =>
            typeof image === 'string' && image.trim().length > 0,
        )
      : [];
    const images = gallery.length
      ? gallery
      : typeof product.image === 'string' && product.image.trim()
        ? [product.image]
        : [];
    return Array.from(new Set(images));
  }, [product.images, product.image]);
  const displayedImage = detailImages[activeImage];
  const usesCoverArt = product.sku === 'BATTLEFIELD-6' || product.sku === 'GTA-VI';

  useEffect(() => {
    setActiveImage(0);
    setImgFailed(false);
  }, [product.id]);

  const discount = product.previousPrice
    ? Math.round((1 - product.price / product.previousPrice) * 100)
    : 0;
  const inBagQty =
    cart.items.find((i) => i.product_id === product.id)?.quantity ?? 0;
  const isBusy = busyProductIds.has(product.id);
  const soldOut = product.stock <= 0;
  const maxReached = !soldOut && inBagQty >= product.stock;
  const disableAdd = soldOut || maxReached || isBusy || degradedReadOnly;

  const handleAdd = async () => {
    if (disableAdd) return;
    await addToCart(product.id);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1000);
  };

  return (
    <main
      className="page-shell detail-shell"
      aria-labelledby="product-title"
    >
      <button
        type="button"
        className="back-link inline-flex items-center gap-1.5"
        onClick={closeProductDetail}
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        {t('Back to collection')}
      </button>

      <div className="detail-layout">
        <div className="detail-media">
          <div className={`detail-art ${product.theme}`}>
          {displayedImage && !imgFailed ? (
            <SmartImage
              key={displayedImage}
              src={displayedImage}
              alt={product.name}
              fit={usesCoverArt ? 'cover' : 'contain'}
              eager
              className={`detail-smart ${product.category === 'Games' ? 'is-poster' : 'is-product'}${usesCoverArt ? ' is-cover-art' : ''}${product.sku === 'GTA-VI' ? ' is-gta-crop' : ''}`}
              fallback={
                <>
                  <span className="smart-image-fallback-mark">{product.icon}</span>
                  <b>{t('Product preview')}</b>
                </>
              }
              onError={() => setImgFailed(true)}
            />
          ) : (
            <>
              <span className="detail-art-orbit" />
              <span className="detail-art-fallback-icon">{product.icon}</span>
              <span className="detail-art-fallback-label">
                {imgFailed ? t('Product image unavailable') : t('Product preview')}
              </span>
            </>
          )}
          <small className="detail-art-caption">
            {t(product.category)} · {product.sku}
          </small>
          </div>

          {detailImages.length > 1 && (
            <div className="detail-gallery-thumbnails" aria-label={t('Product photos')}>
            {detailImages.map((image, index) => (
              <button
                key={`${index}-${image.slice(0, 32)}`}
                type="button"
                className={activeImage === index ? 'is-active' : ''}
                onClick={() => { setActiveImage(index); setImgFailed(false); }}
                aria-label={`${t('Show photo')} ${index + 1}`}
                aria-pressed={activeImage === index}
              >
                <img src={image} alt="" loading="lazy" />
              </button>
            ))}
            </div>
          )}
        </div>

        <section className="detail-copy">
          <div className="eyebrow">
            {t(product.category)} / {t('PRODUCT DETAILS')}
          </div>
          <div className="product-rating">
            {product.review_count ? <><span>★</span> {product.rating.toFixed(1)} <span className="rating-note">· {product.review_count} {t('verified reviews')}</span></> : <span className="rating-note">{t('No verified reviews yet')}</span>}
            <span className="rating-note">· {product.stock} {t('available')}</span>
          </div>

          <h1 id="product-title">{product.name}</h1>
          <p className="detail-description">{t(product.description)}</p>

          {product.details && Object.values(product.details).some((value) => Boolean(value?.trim())) && (
            <dl className="detail-specs">
              {([
                ['Edition', product.details.edition],
                ['Region compatibility', product.details.region],
                ['Condition', product.details.condition],
                ['Warranty', product.details.warranty],
                ['Returns information', product.details.returns],
              ] as const).filter(([, value]) => Boolean(value?.trim())).map(([label, value]) => (
                <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          )}

          {product.sourceUrl && (
            <a
              className="product-source-link inline-flex items-center gap-1"
              href={product.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t('Product information source ↗')}
              <ExternalLink className="w-3 h-3" />
            </a>
          )}

          <div className="detail-price">
            <strong>{money(product.price)}</strong>
            {product.previousPrice && (
              <>
                <del>{money(product.previousPrice)}</del>
                <span className="sale-chip">{discount}% OFF</span>
              </>
            )}
          </div>

          <div className="detail-stock flex items-center gap-2">
            <span
              className="live-dot"
              style={
                soldOut
                  ? { background: '#ef5b78', boxShadow: '0 0 10px #ef5b7888' }
                  : product.stock <= 5
                    ? { background: '#f5b14c', boxShadow: '0 0 10px #f5b14c88' }
                    : undefined
              }
            />
            {soldOut
              ? 'Out of stock · 0 units remaining'
              : product.stock <= 5
                ? `Low stock · Only ${product.stock} units left`
                : `${t('In stock')} · ${product.stock} units available`}
            {inBagQty > 0 && (
              <span className="ml-2 px-2 py-0.5 rounded bg-pink-500/15 border border-pink-400/30 text-pink-200 text-[9.5px] font-mono">
                In bag: {inBagQty}
              </span>
            )}
          </div>

          <motion.button
            type="button"
            whileHover={disableAdd ? undefined : { scale: 1.02 }}
            whileTap={disableAdd ? undefined : { scale: 0.97 }}
            disabled={disableAdd}
            onClick={handleAdd}
            className={`primary-button ${
              disableAdd ? 'opacity-50 !cursor-not-allowed' : ''
            }`}
          >
            {isBusy ? (
              <>
                Updating bag…
                <Loader2 className="w-4 h-4 animate-spin" />
              </>
            ) : soldOut ? (
              <>Sold out</>
            ) : justAdded ? (
              <>
                Added to bag
                <Check className="w-4 h-4" />
              </>
            ) : (
              <>
                {t('Add to bag ')}
                <Plus className="w-4 h-4" />
              </>
            )}
          </motion.button>

          <div className="detail-perks">
            <span>✓ &nbsp;Server-validated real-time PostgreSQL stock</span>
            <span>✓ &nbsp;Idempotent order tracking from your account</span>
            <span>✓ &nbsp;Exact integer DZD pricing before checkout</span>
          </div>
        </section>
      </div>
      <ProductReviews productId={product.id} />
    </main>
  );
}
