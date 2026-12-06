import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  Heart,
  LayoutDashboard,
  Menu,
  Search,
  ShoppingBag,
  User,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { Brand } from './Brand';
import { PreferenceControls } from './PreferenceControls';

export function Header() {
  const {
    route,
    navigate,
    user,
    cart,
    query,
    setQuery,
    t,
    favoriteProductIds,
    nocOpen,
    setNocOpen,
    degradedReadOnly,
    backendConnected,
    latestHop,
    telemetry,
    products,
    openProductDetail,
    money,
  } = useStore();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const searchRef = useRef<HTMLDivElement>(null);

  const searchResults = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return [];
    return products
      .filter((product) => product.category !== 'Lab Fixtures' &&
        [product.name, product.sku, product.category, product.platform ?? '', product.description]
          .join(' ')
          .toLocaleLowerCase()
          .includes(term),
      )
      .sort((a, b) => {
        const aStarts = a.name.toLocaleLowerCase().startsWith(term) ? 0 : 1;
        const bStarts = b.name.toLocaleLowerCase().startsWith(term) ? 0 : 1;
        return aStarts - bStarts;
      })
      .slice(0, 6);
  }, [products, query]);
  const profilePhoto = user ? localStorage.getItem(`pixel-jinx:profile-photo:${user.id}`) : null;

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) setSearchOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const chooseSearchResult = (id: number) => {
    openProductDetail(id);
    setQuery('');
    setSearchOpen(false);
  };

  const activeLb =
    latestHop?.lbNode ??
    telemetry?.lb_nodes.find((l) => l.vip_active_guess)?.id ??
    'VIP';
  const activeApp = latestHop?.appNode ?? telemetry?.app_node ?? 'app';

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Brand />

        <nav className={`main-nav ${mobileMenuOpen ? 'menu-open' : ''}`}>
          <a
            href="#shop"
            className={route === 'shop' ? 'active' : ''}
            onClick={(e) => {
              e.preventDefault();
              setMobileMenuOpen(false);
              navigate('shop');
            }}
          >
            {t('Games & more')}
            {route === 'shop' && (
              <motion.span
                layoutId="nav-active-bar"
                className="nav-motion-bar"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              />
            )}
          </a>
          <a
            href="#orders"
            className={route === 'orders' ? 'active' : ''}
            onClick={(e) => {
              e.preventDefault();
              setMobileMenuOpen(false);
              navigate('orders');
            }}
          >
            {t('My orders')}
            {route === 'orders' && (
              <motion.span
                layoutId="nav-active-bar"
                className="nav-motion-bar"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              />
            )}
          </a>
          {user?.role === 'admin' && (
            <a
              href="#admin"
              className="admin-quick-pill"
              onClick={(e) => {
                e.preventDefault();
                setMobileMenuOpen(false);
                navigate('admin');
              }}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>{t('Dashboard')}</span>
            </a>
          )}
        </nav>

        <div className="header-tools">
          <div className="header-search" ref={searchRef}>
            <label className="search-box group">
              <Search className="w-3.5 h-3.5 text-[#8c8893] group-focus-within:text-[#f348a1] transition-colors shrink-0" />
              <input
                id="global-search"
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-controls="search-related-results"
                aria-expanded={searchOpen && query.trim().length > 0}
                value={query}
                onFocus={() => setSearchOpen(query.trim().length > 0)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveSearchIndex(0);
                  setSearchOpen(e.target.value.trim().length > 0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setSearchOpen(false);
                  if (event.key === 'ArrowDown' && searchResults.length > 0) {
                    event.preventDefault();
                    setSearchOpen(true);
                    setActiveSearchIndex((current) => (current + 1) % searchResults.length);
                  }
                  if (event.key === 'ArrowUp' && searchResults.length > 0) {
                    event.preventDefault();
                    setActiveSearchIndex((current) => (current - 1 + searchResults.length) % searchResults.length);
                  }
                  if (event.key === 'Enter' && searchResults[activeSearchIndex]) {
                    event.preventDefault();
                    chooseSearchResult(searchResults[activeSearchIndex].id);
                  }
                }}
                placeholder={t('Search products')}
                aria-label={t('Search products')}
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => { setQuery(''); setSearchOpen(false); }}
                  className="text-[#8c8893] hover:text-white transition-colors cursor-pointer bg-transparent border-0 p-0.5"
                  aria-label={t('Clear search')}
                >
                  <X className="w-3 h-3" />
                </button>
              ) : null}
            </label>
            {searchOpen && query.trim() && (
              <div className="search-results-popover" id="search-related-results" role="listbox" aria-label={t('Related results')}>
                <div className="search-results-heading">{t('Related results')} <span>{searchResults.length}</span></div>
                {searchResults.length ? searchResults.map((product, index) => (
                  <button
                    key={product.id}
                    type="button"
                    role="option"
                    aria-selected={activeSearchIndex === index}
                    className={'search-result-row' + (activeSearchIndex === index ? ' is-active' : '')}
                    onMouseEnter={() => setActiveSearchIndex(index)}
                    onClick={() => chooseSearchResult(product.id)}
                  >
                    <span className="search-result-thumb">
                      {product.image ? <img src={product.image} alt="" loading="lazy" /> : <b>{product.icon}</b>}
                    </span>
                    <span className="search-result-copy">
                      <strong>{product.name}</strong>
                      <small>{product.category}{product.platform ? ' · ' + product.platform : ''}</small>
                    </span>
                    <span className="search-result-price">{money(product.price)}</span>
                  </button>
                )) : (
                  <div className="search-results-empty">{t('No matching products. Try another name or platform.')}</div>
                )}
                {searchResults.length > 0 && <div className="search-results-hint">{t('Use ↑ ↓ to browse · Enter to open')}</div>}
              </div>
            )}
          </div>

          {/* Live Architecture X-Ray & NOC Drawer Trigger */}
          {user?.role === 'admin' && route === 'admin' && (
          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => setNocOpen(!nocOpen)}
            className={`noc-trigger-pill ${
              !backendConnected
                ? 'is-offline'
                : degradedReadOnly
                  ? 'is-degraded'
                  : 'is-healthy'
            } ${nocOpen ? 'is-open' : ''}`}
            title="Toggle Live Architecture X-Ray & NOC Drawer (Ctrl+J)"
          >
            <span className="noc-pulse-dot" />
            <Activity className="w-3.5 h-3.5 shrink-0" />
            <span className="noc-pill-label">
              {!backendConnected
                ? 'OFFLINE'
                : degradedReadOnly
                  ? 'READ-ONLY'
                  : `${activeLb}→${activeApp}`}
            </span>
          </motion.button>
          )}

          <PreferenceControls />

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.94 }}
            className="icon-button wishlist-header-button"
            onClick={() => navigate('wishlist')}
            aria-label={t('Wishlist')}
            title={t('Wishlist')}
          >
            <Heart className="w-4 h-4" />
            {favoriteProductIds.length > 0 && <span className="wishlist-header-count">{favoriteProductIds.length}</span>}
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.94 }}
            className="icon-button"
            onClick={() =>
              navigate(user?.role === 'admin' ? 'admin' : 'account')
            }
            aria-label="Account"
            title={user ? `${user.name} (${user.role})` : t('Sign in')}
          >
            {user ? (
              <span className="avatar">
                {profilePhoto ? <img src={profilePhoto} alt="" /> : user.name.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <User className="w-4 h-4" />
            )}
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.95 }}
            className="cart-button"
            onClick={() => navigate('cart')}
            aria-label={t('Shopping bag')}
          >
            <ShoppingBag className="w-3.5 h-3.5 text-[#f348a1]" />
            <span>{t('Bag')}</span>
            <AnimatePresence mode="popLayout">
              <motion.span
                key={cart.total_quantity}
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                className="cart-count"
              >
                {cart.total_quantity}
              </motion.span>
            </AnimatePresence>
          </motion.button>

          <button
            type="button"
            className="mobile-menu"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Open menu"
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" />
            ) : (
              <Menu className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
