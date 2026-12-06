import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';
import { exchangeRates } from '../services/preferences';
import { getStorefrontNews, STOREFRONT_NEWS_EVENT, type StorefrontNewsItem } from '../services/storefront-news';

interface HeroSlide {
  id: string;
  title: string;
  subtitle: string;
  image?: string;
  price?: number;
  platform?: string;
  category: string;
  tag: string;
  productId?: number;
}

export function ShopPage() {
  const {
    products,
    loadingCatalog,
    category,
    setCategory,
    sort,
    setSort,
    query,
    setQuery,
    navigate,
    favoriteProductIds,
    recentlyViewedProductIds,
    preferences,
    openProductDetail,
    money,
    t,
  } = useStore();
  const [selectedPlatform, setSelectedPlatform] = useState('All platforms');
  const [minimumPrice, setMinimumPrice] = useState('');
  const [maximumPrice, setMaximumPrice] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [storeNews, setStoreNews] = useState<StorefrontNewsItem[]>(getStorefrontNews);

  useEffect(() => {
    const refreshNews = () => setStoreNews(getStorefrontNews());
    window.addEventListener(STOREFRONT_NEWS_EVENT, refreshNews);
    return () => window.removeEventListener(STOREFRONT_NEWS_EVENT, refreshNews);
  }, []);

  const heroSlides = useMemo<HeroSlide[]>(() => {
    if (storeNews.length > 0) {
      return storeNews.map((story) => {
        const product = products.find((candidate) => candidate.id === story.productId);
        return {
          id: story.id,
          title: story.title,
          subtitle: story.subtitle,
          image: story.image || product?.image,
          price: product?.price,
          platform: product?.platform,
          category: product?.category ?? 'LATEST NEWS',
          tag: product?.tag ?? 'NEWS',
          productId: product?.id,
        };
      }).filter((story) => Boolean(story.image));
    }
    const newArrivals = products
      .filter((product) => product.category !== 'Lab Fixtures' && product.tag.toLowerCase().includes('new'))
      .sort((a, b) => (a.featured_rank ?? 100) - (b.featured_rank ?? 100));
    const fallback = products.filter((product) => product.category !== 'Lab Fixtures');
    return (newArrivals.length ? newArrivals : fallback).slice(0, 4).map((product) => ({
      id: String(product.id),
      title: product.name,
      subtitle: '',
      image: product.image,
      price: product.price,
      platform: product.platform,
      category: product.category,
      tag: product.tag,
      productId: product.id,
    }));
  }, [products, storeNews]);
  const activeHero = heroSlides.length > 0 ? heroSlides[heroIndex % heroSlides.length] : null;

  useEffect(() => {
    if (heroSlides.length < 2) return;
    const timer = window.setInterval(() => {
      setHeroIndex((current) => (current + 1) % heroSlides.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length]);

  const visibleBase = useMemo(
    () => products.filter((product) => product.category !== 'Lab Fixtures'),
    [products],
  );

  const categories = useMemo(() => {
    const cats = new Set<string>();
    for (const p of products) {
      if (p.category === 'Lab Fixtures') continue;
      cats.add(p.category);
    }
    return ['All products', ...Array.from(cats)];
  }, [products]);

  const platformOptions = useMemo(() => {
    const platforms = new Set<string>();
    for (const product of products) {
      if (product.category === 'Lab Fixtures') continue;
      for (const platform of (product.platform ?? '').split(/[\\/,+]/)) {
        const value = platform.trim();
        if (value) platforms.add(value);
      }
    }
    return ['All platforms', ...Array.from(platforms).sort()];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const conversionRate = exchangeRates.dzdPerUnit[preferences.currency];
    const min = minimumPrice ? Number(minimumPrice) * conversionRate : null;
    const max = maximumPrice ? Number(maximumPrice) * conversionRate : null;
    let list = visibleBase.filter(
      (p) =>
        (category === 'All products' || p.category === category) &&
        (selectedPlatform === 'All platforms' || (p.platform ?? '').toLowerCase().includes(selectedPlatform.toLowerCase())) &&
        (!inStockOnly || p.stock > 0) &&
        (min === null || p.price >= min) &&
        (max === null || p.price <= max) &&
        (!q ||
          `${p.name} ${p.sku} ${p.category} ${p.description} ${p.platform ?? ''}`
            .toLowerCase()
            .includes(q)),
    );
    if (sort === 'price-low') list = [...list].sort((a, b) => a.price_cents - b.price_cents);
    if (sort === 'price-high') list = [...list].sort((a, b) => b.price_cents - a.price_cents);
    if (sort === 'rating') list = [...list].sort((a, b) => b.rating - a.rating);
    return list;
  }, [visibleBase, category, query, sort, selectedPlatform, inStockOnly, minimumPrice, maximumPrice, preferences.currency]);

  const recentlyViewed = recentlyViewedProductIds
    .map((id) => products.find((product) => product.id === id))
    .filter((product): product is NonNullable<typeof product> => Boolean(product))
    .slice(0, 4);

  return (
    <main>
      <section className="hero">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="hero-copy"
        >
          <div className="eyebrow">
            <span className="live-dot" /> PIXEL JINX / GAMES &amp; GEAR
          </div>
          <h1>
            {t('Play more.')}
            <br />
            <span>{t('Level up your setup.')}</span>
          </h1>
          <p>
            {t(
              'Discover games, digital gift cards, PC gear, audio, accessories and more in one place.',
            )}
          </p>
          <motion.button
            type="button"
            whileHover={{ scale: 1.02, y: -1 }}
            whileTap={{ scale: 0.97 }}
            className="primary-button"
            onClick={() =>
              document
                .querySelector('#products')
                ?.scrollIntoView({ behavior: 'smooth' })
            }
          >
            {t('Explore the collection ')}
            <span>↘</span>
          </motion.button>
          <div className="hero-footnote">
            <span>✳</span>{' '}
            {t('Your next favorite game or gear starts here')}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, delay: 0.08 }}
          className="hero-art"
        >
          <div className="hero-glow" />
          {activeHero?.image && (
            <AnimatePresence mode="wait">
              <motion.img
                key={activeHero.id}
                className="hero-feature-art"
                src={activeHero.image}
                alt=""
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45 }}
              />
            </AnimatePresence>
          )}
          <motion.div
            animate={{ rotate: [-30, -24, -30] }}
            transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
            className="hero-ring ring-one"
          />
          <motion.div
            animate={{ rotate: [30, 23, 30] }}
            transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
            className="hero-ring ring-two"
          />
          <motion.div
            animate={{ y: [0, -8, 0], rotate: [-12, -9, -12] }}
            transition={{ duration: 5.2, repeat: Infinity, ease: 'easeInOut' }}
            className="hero-object"
          >
            ✦
          </motion.div>
          <div className="hero-note note-top">
            {t('LATEST IN STORE')} <b>{String(heroSlides.length ? (heroIndex % heroSlides.length) + 1 : 1).padStart(2, '0')} / {String(Math.max(heroSlides.length, 1)).padStart(2, '0')}</b>
          </div>
          <div className="hero-note note-bottom">
            <span className="hero-feature-eyebrow">{activeHero ? t(activeHero.category) + ' · ' + t(activeHero.tag) : t('SELECTED FOR YOU')}</span>
            <button type="button" className="hero-feature-title" onClick={() => activeHero?.productId && openProductDetail(activeHero.productId)} disabled={!activeHero?.productId}>
              {activeHero?.title ?? ''}
            </button>
            {activeHero?.price !== undefined && <span>{money(activeHero.price)}</span>}
          </div>
          {heroSlides.length > 1 && (
            <div className="hero-carousel-controls">
              <div className="hero-carousel-dots">
                {heroSlides.map((slide, index) => (
                  <button key={slide.id} type="button" className={index === heroIndex % heroSlides.length ? 'is-active' : ''} onClick={() => setHeroIndex(index)} aria-label={t('Show ') + slide.title} />
                ))}
              </div>
              <div className="hero-carousel-arrows">
                <button type="button" onClick={() => setHeroIndex((current) => (current - 1 + heroSlides.length) % heroSlides.length)} aria-label={t('Previous item')}><ChevronLeft /></button>
                <button type="button" onClick={() => setHeroIndex((current) => (current + 1) % heroSlides.length)} aria-label={t('Next item')}><ChevronRight /></button>
              </div>
            </div>
          )}
          <motion.div
            whileHover={{ rotate: 22, scale: 1.08 }}
            className="hero-sticker"
          >
            JUST
            <br />
            IN<span>↗</span>
          </motion.div>
        </motion.div>
      </section>

      <div className="trust-strip">
        <span>
          <b>✦</b> {t('Games')} &amp; {t('Gift Cards').toLowerCase()}
        </span>
        <i />
        <span>
          <b>◷</b> {t('Order history')}
        </span>
        <i />
        <span>
          <b>⌁</b> HA Distributed Cluster
        </span>
        <i />
        <span>
          <b>◎</b> Algerian dinar pricing
        </span>
      </div>

      {recentlyViewed.length > 0 && (
        <section className="recently-viewed-section" aria-label={t('Recently viewed')}>
          <div className="recently-viewed-heading">
            <div><span className="eyebrow">{t('PICK UP WHERE YOU LEFT OFF')}</span><h2>{t('Recently viewed')}</h2></div>
            <span>{recentlyViewed.length} {t('items')}</span>
          </div>
          <div className="recently-viewed-grid">
            {recentlyViewed.map((product, index) => <ProductCard key={product.id} product={product} index={index} />)}
          </div>
        </section>
      )}

      <section className="catalog-section" id="products">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{t('THE PIXEL JINX COLLECTION')}</div>
            <h2>
              {t('Find your next ')}
              <span>{t('favorite.')}</span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="sort-control">
              {t('Sort by')}
              <select
                id="sort-select"
                value={sort}
                onChange={(e) =>
                  setSort(
                    e.target.value as
                      | 'featured'
                      | 'price-low'
                      | 'price-high'
                      | 'rating',
                  )
                }
              >
                <option value="featured">{t('Featured')}</option>
                <option value="price-low">{t('Price: low to high')}</option>
                <option value="price-high">{t('Price: high to low')}</option>
                <option value="rating">{t('Top rated')}</option>
              </select>
            </label>
          </div>
        </div>

        <div className="catalog-toolbar">
          <button
            type="button"
            className="filter-chip saved-filter"
            onClick={() => navigate('wishlist')}
          >
            {t('Wishlist')} <span>{favoriteProductIds.length}</span>
          </button>
          <div className="category-filters">
            {categories.map((cat) => {
              const selected = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`filter-chip relative overflow-hidden ${
                    selected ? 'selected' : ''
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="category-active-bg"
                      className="absolute inset-0 bg-gradient-to-r from-[#e64396] to-[#a546db] -z-0"
                      transition={{
                        type: 'spring',
                        stiffness: 420,
                        damping: 32,
                      }}
                    />
                  )}
                  <span className="relative z-10">{t(cat)}</span>
                </button>
              );
            })}
          </div>
          <span className="result-count">{filteredProducts.length} items</span>
        </div>

        <div className="catalog-refiners">
          <label className="sort-control">
            {t('Platform')}
            <select value={selectedPlatform} onChange={(event) => setSelectedPlatform(event.target.value)}>
              {platformOptions.map((platform) => <option value={platform} key={platform}>{t(platform)}</option>)}
            </select>
          </label>
          <div className="price-range-filter">
            <span>{t('Price range')} · {preferences.currency}</span>
            <input type="number" min="0" inputMode="decimal" placeholder={t('Min')} value={minimumPrice} onChange={(event) => setMinimumPrice(event.target.value)} aria-label={t('Minimum price')} />
            <span className="price-range-dash">–</span>
            <input type="number" min="0" inputMode="decimal" placeholder={t('Max')} value={maximumPrice} onChange={(event) => setMaximumPrice(event.target.value)} aria-label={t('Maximum price')} />
          </div>
          <label className="availability-filter">
            <input type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} />
            <span>{t('In stock only')}</span>
          </label>
        </div>

        {loadingCatalog ? (
          <div className="product-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="rounded-[10px] border border-white/10 bg-[#1a191e] overflow-hidden animate-pulse"
              >
                <div className="aspect-[1/1.12] bg-white/[0.04]" />
                <div className="p-3.5 space-y-2.5">
                  <div className="h-2.5 w-20 bg-white/10 rounded" />
                  <div className="h-3.5 w-3/4 bg-white/10 rounded" />
                  <div className="h-4 w-1/3 bg-white/10 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredProducts.length > 0 ? (
          <motion.div layout className="product-grid">
            <AnimatePresence mode="popLayout">
              {filteredProducts.map((product, idx) => (
                <ProductCard key={product.id} product={product} index={idx} />
              ))}
            </AnimatePresence>
          </motion.div>
        ) : (
          <div className="empty-state">
            <span>⌕</span>
            <h3>{t('No products found')}</h3>
            <p>{t('Try another search or category.')}</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setQuery('');
                setCategory('All products');
              }}
            >
              {t('Clear filters')}
            </button>
          </div>
        )}
      </section>

    </main>
  );
}
