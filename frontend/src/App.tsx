import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { StoreProvider, useStore } from './context/StoreContext';
import { Header } from './components/Header';
import { DegradedBanner } from './components/DegradedBanner';
import { Footer } from './components/Footer';
import { NocDrawer } from './components/NocDrawer';
import { ToastStack } from './components/ToastStack';
import { ShopPage } from './pages/ShopPage';
import { WishlistPage } from './pages/WishlistPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { AccountPage } from './pages/AccountPage';
import { RegisterPage } from './pages/RegisterPage';
import { OrdersPage } from './pages/OrdersPage';
import { SupportPage } from './pages/SupportPage';
import { ConfirmationPage } from './pages/ConfirmationPage';
import { AdminPage } from './pages/AdminPage';

function AppShell() {
  const {
    route,
    navigate,
    user,
    authChecking,
    selectedProductId,
    products,
    loadingCatalog,
    closeProductDetail,
    t,
  } = useStore();

  // Redirect non-admin visiting #admin once role verification completes
  useEffect(() => {
    if (!authChecking && route === 'admin' && user?.role !== 'admin') {
      navigate(user ? 'shop' : 'account');
    }
  }, [authChecking, route, user, navigate]);

  const selectedProduct = selectedProductId
    ? products.find((p) => p.id === selectedProductId) ?? null
    : null;

  if (route === 'admin' && user?.role === 'admin') {
    return (
      <>
        <DegradedBanner />
        <AdminPage />
      <NocDrawer />
        <ToastStack />
      </>
    );
  }

  const renderPage = () => {
    if (selectedProduct) {
      return <ProductDetailPage product={selectedProduct} />;
    }
    if (selectedProductId !== null) {
      return (
        <main className="page-shell product-unavailable" aria-live="polite">
          <div className="eyebrow">PIXEL JINX / PRODUCT</div>
          <h1>
            {loadingCatalog
              ? t('Loading product…')
              : t('This product is unavailable')}
          </h1>
          <p>
            {loadingCatalog
              ? t('We are loading the latest product information.')
              : t('This item may have been removed from the collection.')}
          </p>
          {!loadingCatalog && (
            <button
              type="button"
              className="secondary-button"
              onClick={closeProductDetail}
            >
              {t('Back to collection')}
            </button>
          )}
        </main>
      );
    }
    switch (route) {
      case 'cart':
        return <CartPage />;
      case 'checkout':
        return <CheckoutPage />;
      case 'account':
        return <AccountPage />;
      case 'register':
        return <RegisterPage />;
      case 'orders':
        return <OrdersPage />;
      case 'wishlist':
        return <WishlistPage />;
      case 'support':
        return <SupportPage />;
      case 'confirmation':
        return <ConfirmationPage />;
      case 'shop':
      default:
        return <ShopPage />;
    }
  };

  const viewKey = selectedProduct ? `product-${selectedProduct.id}` : route;

  return (
    <>
      <Header />
      {user?.role !== 'admin' && <DegradedBanner />}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="route-transition-shell"
        >
          {renderPage()}
        </motion.div>
      </AnimatePresence>
      <Footer />
      <ToastStack />
    </>
  );
}

export function App() {
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}
