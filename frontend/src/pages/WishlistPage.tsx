import { Heart, ShoppingBag } from 'lucide-react';
import { ProductCard } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';

export function WishlistPage() {
  const { products, favoriteProductIds, navigate, t } = useStore();
  const savedProducts = favoriteProductIds
    .map((id) => products.find((product) => product.id === id))
    .filter((product): product is NonNullable<typeof product> => Boolean(product));

  return (
    <main className="page-shell wishlist-page">
      <div className="page-heading wishlist-heading">
        <div>
          <div className="eyebrow">PIXEL JINX / YOUR PICKS</div>
          <h1>{t('Your wishlist')}</h1>
          <p>{t('Keep the games and gear you love together.')}</p>
        </div>
        <span className="wishlist-total"><Heart /> {savedProducts.length} {t('saved items')}</span>
      </div>

      {savedProducts.length > 0 ? (
        <div className="product-grid wishlist-grid">
          {savedProducts.map((product, index) => (
            <ProductCard key={product.id} product={product} index={index} />
          ))}
        </div>
      ) : (
        <section className="wishlist-empty">
          <span className="wishlist-empty-icon"><Heart /></span>
          <h2>{t('Your wishlist is waiting')}</h2>
          <p>{t('Tap the heart on any product to save it here for later.')}</p>
          <button type="button" className="primary-button" onClick={() => navigate('shop')}>
            <ShoppingBag className="w-4 h-4" /> {t('Explore products')}
          </button>
        </section>
      )}
    </main>
  );
}
