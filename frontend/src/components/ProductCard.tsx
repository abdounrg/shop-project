import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpRight, Check, Heart, Loader2, Plus } from 'lucide-react';
import type { Product } from '../types';
import { useStore } from '../context/StoreContext';
import { SmartImage } from './SmartImage';

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function ProductCard({
  product,
  index = 0,
}: {
  product: Product;
  index?: number;
}) {
  const {
    openProductDetail,
    addToCart,
    cart,
    busyProductIds,
    degradedReadOnly,
    money,
    t,
    favoriteProductIds,
    toggleFavoriteProduct,
  } = useStore();
  const [justAdded, setJustAdded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const inBagQty =
    cart.items.find((i) => i.product_id === product.id)?.quantity ?? 0;
  const isBusy = busyProductIds.has(product.id);
  const soldOut = product.stock <= 0;
  const maxReached = !soldOut && inBagQty >= product.stock;
  const lowStock = product.stock > 0 && product.stock <= 5;
  const isFavorite = favoriteProductIds.includes(product.id);
  const disableAdd = soldOut || maxReached || isBusy || degradedReadOnly;

  const handleAdd = async () => {
    if (disableAdd) return;
    await addToCart(product.id);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 900);
  };

  const renderFallbackArt = () => {
    if (product.category === 'Games') {
      return (
        <>
          <span className="image-orbit" />
          <span className="poster-symbol">{product.icon}</span>
          <span className="poster-title">{product.name}</span>
        </>
      );
    }
    if (product.category === 'Gift Cards') {
      return (
        <>
          <span className="image-orbit" />
          <span className="gift-card-art">
            <b>{product.name.split(' ')[0]}</b>
            <span>GIFT CARD</span>
            <i>{product.icon}</i>
          </span>
        </>
      );
    }
    return (
      <>
        <span className="image-orbit" />
        <span className="product-emoji">{product.icon}</span>
      </>
    );
  };

  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 16 }}
      animate={{
        opacity: 1,
        y: 0,
        transition: {
          duration: 0.42,
          delay: Math.min(index * 0.035, 0.28),
          ease: EASE_OUT,
        },
      }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.18 } }}
      whileHover={{ y: -6, transition: { type: 'spring', stiffness: 380, damping: 26 } }}
      transition={{ layout: { duration: 0.32, ease: EASE_OUT } }}
      className={`product-card group ${soldOut ? 'is-sold-out' : ''}`}
    >
      <div className="product-visual">
      <button
        type="button"
        className={`product-image ${product.theme}`}
        onClick={() => openProductDetail(product.id)}
        aria-label={`View ${product.name}`}
      >
        {product.image && !imgFailed ? (
          <SmartImage
            src={product.image}
            alt={product.name}
            fit="contain"
            eager={index < 8}
            className={product.category === 'Games' ? 'is-poster' : 'is-product'}
            fallback={
              <>
                <span className="smart-image-fallback-mark">{product.icon}</span>
                <b>{product.name}</b>
              </>
            }
            onError={() => setImgFailed(true)}
          />
        ) : (
          renderFallbackArt()
        )}

        <span className="product-tag">
          {soldOut ? 'SOLD OUT' : product.tag}
        </span>

        {product.platform && (
          <span className="platform-tag">{product.platform}</span>
        )}

        {inBagQty > 0 && (
          <span className="in-bag-pill">
            {t('Bag')} × {inBagQty}
          </span>
        )}

        <span className="image-caption">{t(product.category)}</span>
      </button>
      <button
        type="button"
        className={'favorite-button' + (isFavorite ? ' is-favorite' : '')}
        onClick={() => toggleFavoriteProduct(product.id)}
        aria-label={isFavorite ? 'Remove from saved products' : 'Save product'}
        aria-pressed={isFavorite}
        title={isFavorite ? t('Saved') : t('Save for later')}
      >
        <Heart className="w-4 h-4" fill={isFavorite ? 'currentColor' : 'none'} />
      </button>
      </div>

      <div className="product-info">
        <div className="product-meta-row">
          <span
            className={`stock-pill ${
              soldOut ? 'is-out' : lowStock ? 'is-low' : 'is-in'
            }`}
          >
            <i />
            {soldOut
              ? t('Out of stock')
              : lowStock
                ? `${product.stock} ${t('left')}`
                : t('In stock')}
          </span>
          {product.review_count ? (
            <span className="card-rating-pill">
              <b>★</b> {product.rating.toFixed(1)}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          className="product-name"
          onClick={() => openProductDetail(product.id)}
          aria-label={`View details for ${product.name}`}
        >
          <span>{product.name}</span>
          <small className="product-open-hint">
            {t('View details')} <ArrowUpRight className="w-3 h-3" />
          </small>
        </button>

        <div className="product-bottom">
          <div>
            <strong>{money(product.price)}</strong>
            {product.previousPrice && (
              <del>{money(product.previousPrice)}</del>
            )}
          </div>

          <motion.button
            type="button"
            whileHover={disableAdd ? undefined : { scale: 1.08 }}
            whileTap={disableAdd ? undefined : { scale: 0.9 }}
            disabled={disableAdd}
            onClick={handleAdd}
            className={`add-button ${justAdded ? 'is-added' : ''} ${
              disableAdd ? 'is-disabled' : ''
            }`}
            aria-label={`Add ${product.name} to bag`}
            title={
              soldOut
                ? 'Out of stock'
                : degradedReadOnly
                  ? 'Read-only failover mode'
                  : maxReached
                    ? t('Stock limit reached')
                    : `${t('Add to bag ')}${product.name}`
            }
          >
            {isBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" />
            ) : justAdded ? (
              <Check className="w-3.5 h-3.5 mx-auto" />
            ) : (
              <Plus className="w-4 h-4 mx-auto" />
            )}
          </motion.button>
        </div>
      </div>
    </motion.article>
  );
}
