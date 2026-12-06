import { useEffect } from 'react';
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
  const { route, navigate, user, selectedProductId, products } = useStore();

  // Redirect non-admin visiting #admin cleanly to sign-in
  useEffect(() => {
    if (route === 'admin' && user?.role !== 'admin') {
      navigate('account');
    }
  }, [route, user, navigate]);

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

  return (
    <>
      <Header />
      {user?.role !== 'admin' && <DegradedBanner />}
      {renderPage()}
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
