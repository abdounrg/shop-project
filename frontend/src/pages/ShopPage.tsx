import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';
import { exchangeRates } from '../services/preferences';
import { getStorefrontNews, saveStorefrontNews, STOREFRONT_NEWS_EVENT } from '../services/storefront-news';
import { api } from '../services/api-client';
import type { StorefrontNewsItem } from '../types';

interface HeroSlide {
  id: string;
  title: string;
  subtitle: string;
  image?: string;
  price?: number;
  previousPrice?: number;
  platform?: string;
  category: string;
  tag: string;
  icon?: string;
  theme?: string;
  productId?: number;
}

function platformKey(platform: string): string {
  const normalized = platform.trim().replace(/\s+/g, ' ').toLowerCase();
  if (normalized.startsWith('xbox ') || normalized === 'xbox') return 'xbox';
  if (normalized === 'ps5' || normalized === 'playstation 5') return 'ps5';
  return normalized;
}

function platformLabel(platform: string): string {
  const key = platformKey(platform);
  if (key === 'xbox') return 'Xbox';
  if (key === 'ps5') return 'PS5';
  return platform.trim().replace(/\s+/g, ' ');
}

export function ShopPage() {
  const {
    products,
    loadingCatalog,
    catalogError,
    refreshCatalog,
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
  const [heroPaused, setHeroPaused] = useState(false);
  const [failedHeroImages, setFailedHeroImages] = useState<Record<string, boolean>>({});
  const [storeNews, setStoreNews] = useState<StorefrontNewsItem[]>(getStorefrontNews);

  useEffect(() => {
    let active = true;
    void api.getStorefrontNews().then((stories) => {
      if (!active) return;
      setStoreNews(stories);
      if (stories.length > 0) saveStorefrontNews(stories);
    }).catch((error: unknown) => {
      console.error('Could not load storefront stories from the store.', error);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const refreshNews = () => setStoreNews(getStorefrontNews());
    window.addEventListener(STOREFRONT_NEWS_EVENT, refreshNews);
    return () => window.removeEventListener(STOREFRONT_NEWS_EVENT, refreshNews);
  }, []);

  const candidateHeroSlides = useMemo<HeroSlide[]>(() => {
    if (storeNews.length > 0) {
      return storeNews.map((story) => {
        const product = products.find((candidate) => candidate.id === story.productId);
        return {
          id: story.id,
          title: story.title,
          subtitle: story.subtitle || product?.description || '',
          image: story.image || product?.image,
          price: product?.price,
          previousPrice: product?.previousPrice,
          platform: product?.platform,
          category: product?.category ?? 'LATEST NEWS',
          tag: product?.tag ?? 'FEATURED',
          icon: product?.icon ?? '✦',
          theme: product?.theme ?? 'violet',
          productId: product?.id,
        };
      });
    }
    const candidates = products
      .filter((product) => product.category !== 'Lab Fixtures' && Boolean(product.image))
      .sort((a, b) => (a.featured_rank ?? 100) - (b.featured_rank ?? 100));
    return candidates.slice(0, 8).map((product) => ({
      id: String(product.id),
      title: product.name,
      subtitle: product.description,
      image: product.image,
      price: product.price,
      previousPrice: product.previousPrice,
      platform: product.platform,
      category: product.category,
      tag: product.tag,
      icon: product.icon,
      theme: product.theme,
      productId: product.id,
    }));
  }, [products, storeNews]);

  useEffect(() => {
    for (const slide of candidateHeroSlides) {
      if (!slide.image || failedHeroImages[slide.image] !== undefined) continue;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      const url = slide.image;
      img.onload = () => {
        setFailedHeroImages((prev) =>
          prev[url] === false ? prev : { ...prev, [url]: false },
        );
      };
      img.onerror = () => {
        setFailedHeroImages((prev) => ({ ...prev, [url]: true }));
      };
      img.src = url;
    }
  }, [candidateHeroSlides, failedHeroImages]);

  const heroSlides = useMemo<HeroSlide[]>(() => {
    if (storeNews.length > 0) return candidateHeroSlides;
    const valid = candidateHeroSlides.filter(
      (slide) => !slide.image || failedHeroImages[slide.image] !== true,
    );
    return (valid.length > 0 ? valid : candidateHeroSlides).slice(0, 5);
  }, [candidateHeroSlides, failedHeroImages, storeNews.length]);

  const activeHero = heroSlides.length > 0 ? heroSlides[heroIndex % heroSlides.length] : null;
  const activeHeroImageOk = Boolean(
    activeHero?.image && failedHeroImages[activeHero.image] !== true,
  );

  useEffect(() => {
    if (heroSlides.length < 2 || heroPaused) return;
    const timer = window.setInterval(() => {
      setHeroIndex((current) => (current + 1) % heroSlides.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, heroPaused]);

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
    const platforms = new Map<string, string>();
    for (const product of products) {
      if (product.category !== 'Games') continue;
      for (const platform of (product.platform ?? '').split(/[\\/,+]/)) {
        const label = platformLabel(platform);
        const key = platformKey(platform);
        if (key && !platforms.has(key)) platforms.set(key, label);
      }
    }
    return ['All platforms', ...Array.from(platforms.values()).sort()];
  }, [products]);

  useEffect(() => {
    if (!platformOptions.includes(selectedPlatform)) {
      setSelectedPlatform('All platforms');
    }
  }, [platformOptions, selectedPlatform]);

  const matchesPlatform = (product: (typeof visibleBase)[number]) =>
    selectedPlatform === 'All platforms' ||
    product.category === 'Gift Cards' ||
    (product.category === 'Games' &&
      (product.platform ?? '')
        .split(/[\\/,+]/)
        .some((platform) => platformKey(platform) === platformKey(selectedPlatform)));

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const conversionRate = exchangeRates.dzdPerUnit[preferences.currency];
    const min = minimumPrice ? Number(minimumPrice) * conversionRate : null;
    const max = maximumPrice ? Number(maximumPrice) * conversionRate : null;
    let list = visibleBase.filter(
      (p) =>
        (category === 'All products' || p.category === category) &&
        matchesPlatform(p) &&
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
    .filter(matchesPlatform)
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
            <span className="live-dot" /> PIXEL JINX / GAMES &amp; GIFT CARDS
          </div>
          <h1>
            {t('Play more.')}
            <br />
            <span>{t('Level up your game.')}</span>
          </h1>
          <p>
            {t(
              'Shop games and digital gift cards in one place.',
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
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className={`hero-art ${activeHero?.theme ?? 'violet'}`}
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
        >
          <div className="hero-glow" />
          <AnimatePresence mode="wait">
            {activeHero && (
              <motion.div
                key={activeHero.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="hero-stage"
              >
                {activeHeroImageOk && activeHero.image && (
                  <img
                    className="hero-backdrop-art"
                    src={activeHero.image}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedHeroImages((prev) => ({
                        ...prev,
                        [activeHero.image!]: true,
                      }))
                    }
                  />
                )}

                <div className="hero-stage-copy">
                  <div className="hero-stage-badges">
                    <span className="hero-badge-pill is-accent">
                      {t(activeHero.tag)}
                    </span>
                    <span className="hero-badge-pill">
                      {t(activeHero.category)}
                    </span>
                    {activeHero.platform && (
                      <span className="hero-badge-pill is-muted">
                        {activeHero.platform}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="hero-feature-title"
                    onClick={() =>
                      activeHero.productId && openProductDetail(activeHero.productId)
                    }
                    disabled={!activeHero.productId}
                  >
                    {activeHero.title}
                  </button>

                  {activeHero.subtitle && (
                    <p className="hero-feature-desc">
                      {t(activeHero.subtitle)}
                    </p>
                  )}

                  <div className="hero-stage-footer">
                    {activeHero.price !== undefined && (
                      <div className="hero-price-group">
                        <strong>{money(activeHero.price)}</strong>
                        {activeHero.previousPrice && (
                          <del>{money(activeHero.previousPrice)}</del>
                        )}
                      </div>
                    )}
                    {activeHero.productId && (
                      <button
                        type="button"
                        className="hero-cta-pill"
                        onClick={() => openProductDetail(activeHero.productId!)}
                      >
                        {t('View details')} <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className="hero-stage-poster"
                  onClick={() =>
                    activeHero.productId && openProductDetail(activeHero.productId)
                  }
                  disabled={!activeHero.productId}
                  aria-label={activeHero.title}
                >
                  {activeHeroImageOk && activeHero.image ? (
                    <img
                      src={activeHero.image}
                      alt={activeHero.title}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      onError={() =>
                        setFailedHeroImages((prev) => ({
                          ...prev,
                          [activeHero.image!]: true,
                        }))
                      }
                    />
                  ) : (
                    <div className="hero-poster-fallback">
                      <span>{activeHero.icon ?? '✦'}</span>
                      <b>{activeHero.title}</b>
                    </div>
                  )}
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {heroSlides.length > 1 && (
            <div className="hero-carousel-controls">
              <div className="hero-carousel-dots">
                {heroSlides.map((slide, index) => (
                  <button
                    key={slide.id}
                    type="button"
                    className={
                      index === heroIndex % heroSlides.length ? 'is-active' : ''
                    }
                    onClick={() => setHeroIndex(index)}
                    aria-label={t('Show ') + slide.title}
                  />
                ))}
              </div>
              <div className="hero-carousel-arrows">
                <button
                  type="button"
                  onClick={() =>
                    setHeroIndex(
                      (current) =>
                        (current - 1 + heroSlides.length) % heroSlides.length,
                    )
                  }
                  aria-label={t('Previous item')}
                >
                  <ChevronLeft />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setHeroIndex((current) => (current + 1) % heroSlides.length)
                  }
                  aria-label={t('Next item')}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </section>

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

        {catalogError && (
          <div className="catalog-fetch-error" role="status">
            <span>{t('Could not fetch the latest catalog. You can retry now.')}</span>
            <button type="button" onClick={() => void refreshCatalog()}>
              {t('Retry')}
            </button>
          </div>
        )}

        {loadingCatalog ? (
          <div className="product-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="rounded-[12px] border border-white/10 bg-[#18171e] overflow-hidden animate-pulse"
              >
                <div className="aspect-[4/4.5] bg-white/[0.04]" />
                <div className="p-3.5 space-y-2.5">
                  <div className="h-2.5 w-20 bg-white/10 rounded" />
                  <div className="h-3.5 w-3/4 bg-white/10 rounded" />
                  <div className="h-4 w-1/3 bg-white/10 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredProducts.length > 0 ? (
          <div className="product-grid">
            {filteredProducts.map((product, idx) => (
              <ProductCard key={product.id} product={product} index={idx} />
            ))}
          </div>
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
