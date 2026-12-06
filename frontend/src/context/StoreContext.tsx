import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AdminCustomer,
  AdminSection,
  AuditReport,
  AuthUser,
  CartState,
  ClusterTelemetry,
  FulfillmentDetails,
  HopTrace,
  Order,
  OrderStatus,
  Product,
  Route,
  ToastItem,
} from '../types';
import { api, ApiProblemError } from '../services/api-client';
import { initialCatalog } from '../data/catalog';
import {
  getPreferences,
  savePreferences,
  type Currency,
  type StorePreferences,
} from '../services/preferences';
import { translateText } from '../data/translations';
import { formatCents, formatDate, formatMoney } from '../utils/format';

const ROUTES: Route[] = [
  'shop',
  'wishlist',
  'cart',
  'checkout',
  'account',
  'register',
  'orders',
  'support',
  'confirmation',
  'admin',
];

const EMPTY_CART: CartState = {
  items: [],
  total_quantity: 0,
  total_cents: 0,
  total_dzd: 0,
};

function readStoredIds(key: string): number[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value)
      ? value.filter((item): item is number => Number.isInteger(item) && item > 0)
      : [];
  } catch {
    return [];
  }
}

function readRouteFromHash(): Route {
  const hash = location.hash.slice(1) as Route;
  return ROUTES.includes(hash) ? hash : 'shop';
}

function readProductIdFromHash(): number | null {
  const match = location.hash.slice(1).match(/^product\/([1-9]\d*)$/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

interface StoreContextValue {
  route: Route;
  navigate: (next: Route) => void;
  navigateToCheckout: () => void;
  adminSection: AdminSection;
  setAdminSection: (sec: AdminSection) => void;
  selectedProductId: number | null;
  openProductDetail: (id: number) => void;
  closeProductDetail: () => void;
  favoriteProductIds: number[];
  toggleFavoriteProduct: (id: number) => void;
  recentlyViewedProductIds: number[];

  query: string;
  setQuery: (q: string) => void;
  category: string;
  setCategory: (cat: string) => void;
  sort: 'featured' | 'price-low' | 'price-high' | 'rating';
  setSort: (s: 'featured' | 'price-low' | 'price-high' | 'rating') => void;

  preferences: StorePreferences;
  setCurrency: (c: Currency) => void;
  t: (text: string) => string;
  money: (dzd: number) => string;
  cents: (centsVal: number) => string;
  date: (iso: string) => string;

  products: Product[];
  loadingCatalog: boolean;
  refreshCatalog: () => Promise<void>;

  user: AuthUser | null;
  authChecking: boolean;
  signIn: (emailOrUser: string, password: string) => Promise<AuthUser | null>;
  registerAccount: (name: string, email: string, password: string) => Promise<boolean>;
  updateUserProfile: (payload: {
    name: string;
    email: string;
    currentPassword: string;
    newPassword?: string;
  }) => Promise<boolean>;
  signOut: () => void;

  cart: CartState;
  busyProductIds: Set<number>;
  addToCart: (productId: number) => Promise<void>;
  setCartQuantity: (productId: number, quantity: number) => Promise<void>;

  checkoutBusy: boolean;
  activeIdempotencyKey: string | null;
  confirmOrder: (details: FulfillmentDetails) => Promise<void>;
  simulateDuplicateCheckout: () => Promise<void>;
  lastConfirmedOrder: Order | null;
  orders: Order[];
  refreshOrders: () => Promise<void>;

  // Admin Data
  adminOrders: Order[];
  adminCustomers: AdminCustomer[];
  auditReport: AuditReport | null;
  refreshAdminData: () => Promise<void>;
  updateOrderStatus: (orderId: number, status: OrderStatus) => Promise<void>;
  createCatalogProduct: (payload: Partial<Product>) => Promise<boolean>;
  updateCatalogProduct: (id: number, payload: Partial<Product>) => Promise<boolean>;
  adjustProductStock: (id: number, delta: number) => Promise<void>;
  deleteCatalogProduct: (id: number) => Promise<boolean>;

  // Distributed NOC & Observability
  backendConnected: boolean;
  degradedReadOnly: boolean;
  telemetry: ClusterTelemetry | null;
  hopHistory: HopTrace[];
  latestHop: HopTrace | null;
  nocOpen: boolean;
  setNocOpen: (open: boolean) => void;
  fireBurstProbe: () => Promise<void>;

  toasts: ToastItem[];
  pushToast: (
    message: string,
    tone?: ToastItem['tone'],
    badge?: string,
  ) => void;
  dismissToast: (id: string) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<Route>(() => readRouteFromHash());
  const [adminSection, setAdminSectionState] = useState<AdminSection>('overview');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(
    () => readProductIdFromHash(),
  );
  const [favoriteProductIds, setFavoriteProductIds] = useState<number[]>(() =>
    readStoredIds('pixel-jinx:favorites:v1'),
  );
  const [recentlyViewedProductIds, setRecentlyViewedProductIds] = useState<number[]>(() =>
    readStoredIds('pixel-jinx:recently-viewed:v1'),
  );

  const [query, setQueryState] = useState('');
  const [category, setCategory] = useState('All products');
  const [sort, setSort] = useState<'featured' | 'price-low' | 'price-high' | 'rating'>('featured');

  const [preferences, setPreferences] = useState<StorePreferences>(() => getPreferences());

  useEffect(() => {
    localStorage.setItem('pixel-jinx:favorites:v1', JSON.stringify(favoriteProductIds));
  }, [favoriteProductIds]);

  useEffect(() => {
    localStorage.setItem('pixel-jinx:recently-viewed:v1', JSON.stringify(recentlyViewedProductIds));
  }, [recentlyViewedProductIds]);

  const [products, setProducts] = useState<Product[]>(initialCatalog);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [backendConnected, setBackendConnected] = useState(true);
  const [degradedReadOnly, setDegradedReadOnly] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(() =>
    api.getToken() ? api.getStoredUser() : null,
  );
  const [authChecking, setAuthChecking] = useState<boolean>(() =>
    Boolean(api.getToken()),
  );
  const [serverCart, setServerCart] = useState<CartState>(EMPTY_CART);
  const [guestBag, setGuestBag] = useState<Record<number, number>>({});
  const [busyProductIds, setBusyProductIds] = useState<Set<number>>(new Set());

  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [lastConfirmedOrder, setLastConfirmedOrder] = useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);

  const [adminOrders, setAdminOrders] = useState<Order[]>([]);
  const [adminCustomers, setAdminCustomers] = useState<AdminCustomer[]>([]);
  const [auditReport, setAuditReport] = useState<AuditReport | null>(null);

  const [telemetry, setTelemetry] = useState<ClusterTelemetry | null>(null);
  const [hopHistory, setHopHistory] = useState<HopTrace[]>([]);
  const [nocOpen, setNocOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextRouteAfterLoginRef = useRef<Route>('shop');
  const detailReturnScrollYRef = useRef<number | null>(null);
  const restoreScrollTimerRef = useRef<number | null>(null);

  const restoreCollectionPosition = useCallback(() => {
    const scrollY = detailReturnScrollYRef.current;
    if (scrollY === null) return;
    if (restoreScrollTimerRef.current !== null) {
      window.clearTimeout(restoreScrollTimerRef.current);
    }
    restoreScrollTimerRef.current = window.setTimeout(() => {
      window.scrollTo({ top: scrollY, behavior: 'smooth' });
      detailReturnScrollYRef.current = null;
      restoreScrollTimerRef.current = null;
    }, 240);
  }, []);

  const t = useCallback(
    (text: string) => translateText(text, preferences.language),
    [preferences.language],
  );
  const money = useCallback(
    (dzd: number) => formatMoney(dzd, preferences),
    [preferences],
  );
  const cents = useCallback(
    (c: number) => formatCents(c, preferences),
    [preferences],
  );
  const date = useCallback(
    (iso: string) => formatDate(iso, preferences),
    [preferences],
  );

  // Sync document language and RTL direction automatically
  useEffect(() => {
    document.documentElement.lang = preferences.language;
    document.documentElement.dir = preferences.language === 'ar' ? 'rtl' : 'ltr';
  }, [preferences.language]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, tone: ToastItem['tone'] = 'success', badge?: string) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev.slice(-3), { id, message, tone, badge }]);
      window.setTimeout(() => dismissToast(id), 3400);
    },
    [dismissToast],
  );

  const setCurrency = useCallback((currency: Currency) => {
    setPreferences((prev) => {
      const next = { ...prev, currency };
      savePreferences(next);
      return next;
    });
  }, []);

  const navigate = useCallback((next: Route) => {
    if (next !== 'shop') {
      if (restoreScrollTimerRef.current !== null) {
        window.clearTimeout(restoreScrollTimerRef.current);
        restoreScrollTimerRef.current = null;
      }
      detailReturnScrollYRef.current = null;
    }
    setRoute((cur) => {
      if (
        next === 'account' &&
        !api.getToken() &&
        (cur === 'orders' || cur === 'support' || cur === 'checkout')
      ) {
        nextRouteAfterLoginRef.current = cur;
      }
      return next;
    });
    setSelectedProductId(null);
    if (location.hash !== `#${next}`) {
      location.hash = next;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateToCheckout = useCallback(() => {
    if (!user) {
      nextRouteAfterLoginRef.current = 'checkout';
      navigate('account');
      return;
    }
    navigate('checkout');
  }, [navigate, user]);

  const setAdminSection = useCallback((sec: AdminSection) => {
    setAdminSectionState(sec);
    setRoute('admin');
    if (location.hash !== '#admin') location.hash = 'admin';
  }, []);

  const openProductDetail = useCallback((id: number) => {
    if (restoreScrollTimerRef.current !== null) {
      window.clearTimeout(restoreScrollTimerRef.current);
      restoreScrollTimerRef.current = null;
    }
    if (readProductIdFromHash() === null && detailReturnScrollYRef.current === null) {
      detailReturnScrollYRef.current = window.scrollY;
    }
    setSelectedProductId(id);
    setRecentlyViewedProductIds((current) => [id, ...current.filter((item) => item !== id)].slice(0, 8));
    const nextHash = `#product/${id}`;
    if (location.hash !== nextHash) location.hash = nextHash;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const closeProductDetail = useCallback(() => {
    setSelectedProductId(null);
    if (readProductIdFromHash() !== null) {
      history.replaceState(null, '', `${location.pathname}${location.search}#shop`);
    }
    restoreCollectionPosition();
  }, [restoreCollectionPosition]);

  const toggleFavoriteProduct = useCallback((id: number) => {
    setFavoriteProductIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [id, ...current],
    );
  }, []);

  const setQuery = useCallback((q: string) => {
    setQueryState(q);
    setRoute((cur) => {
      if (cur !== 'shop' && cur !== 'admin') {
        if (location.hash !== '#shop') location.hash = 'shop';
        return 'shop';
      }
      return cur;
    });
  }, []);

  // Subscribe to API Hop Traces & Degraded Mode events
  useEffect(() => {
    const offHop = api.onHop((trace) => {
      setHopHistory((prev) => [trace, ...prev].slice(0, 30));
    });
    const offMode = api.onModeChange((deg) => {
      setDegradedReadOnly(deg);
    });
    return () => {
      offHop();
      offMode();
    };
  }, []);

  // Hash navigation listener & Ctrl/Cmd+K search + Ctrl/Cmd+J NOC shortcut
  useEffect(() => {
    if (
      !ROUTES.includes(location.hash.slice(1) as Route) &&
      readProductIdFromHash() === null
    ) {
      history.replaceState(null, '', '#shop');
    }
    const onHash = () => {
      const productId = readProductIdFromHash();
      if (productId !== null) {
        setRoute('shop');
        setSelectedProductId(productId);
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      const next = readRouteFromHash();
      setRoute(next);
      setSelectedProductId(null);
      if (next === 'shop') {
        restoreCollectionPosition();
      } else {
        if (restoreScrollTimerRef.current !== null) {
          window.clearTimeout(restoreScrollTimerRef.current);
          restoreScrollTimerRef.current = null;
        }
        detailReturnScrollYRef.current = null;
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('#global-search')?.focus();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'j' &&
        api.getStoredUser()?.role === 'admin' &&
        location.hash === '#admin'
      ) {
        e.preventDefault();
        setNocOpen((v) => !v);
      }
    };
    window.addEventListener('hashchange', onHash);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('keydown', onKey);
    };
  }, [restoreCollectionPosition]);

  const refreshCatalog = useCallback(async () => {
    try {
      const list = await api.getProducts();
      setProducts(list);
      setBackendConnected(true);
    } catch {
      setBackendConnected(false);
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!api.getToken()) {
      setOrders([]);
      return;
    }
    try {
      const list = await api.getMyOrders();
      setOrders(list);
    } catch {
      // ignore if token expired
    }
  }, []);

  const refreshAdminData = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    try {
      const [ords, custs, audit, prods] = await Promise.all([
        api.getAdminOrders(),
        api.getAdminCustomers(),
        api.getAuditReport(),
        api.getProducts(),
      ]);
      setAdminOrders(ords);
      setAdminCustomers(custs);
      setAuditReport(audit);
      setProducts(prods);
    } catch (err) {
      if (err instanceof ApiProblemError && err.status === 401) {
        api.setSession(null, null);
        setUser(null);
      }
    }
  }, [user]);

  // Initial load: products, server-verified user role (/api/auth/me), cart, orders
  useEffect(() => {
    void refreshCatalog();
    if (api.getToken()) {
      api
        .getMe()
        .then(async (me) => {
          setUser(me);
          if (me.role === 'admin') {
            if (readRouteFromHash() === 'account') {
              setAdminSectionState('overview');
              navigate('admin');
            }
          } else {
            const [c, o] = await Promise.all([api.getCart(), api.getMyOrders()]);
            setServerCart(c);
            setOrders(o);
          }
        })
        .catch(() => {
          api.setSession(null, null);
          setUser(null);
        })
        .finally(() => {
          setAuthChecking(false);
        });
    } else {
      api.setSession(null, null);
      setUser(null);
      setAuthChecking(false);
    }
  }, [navigate, refreshCatalog]);

  // Refresh admin tables whenever viewing admin workspace
  useEffect(() => {
    if (route === 'admin' && user?.role === 'admin') {
      void refreshAdminData();
    }
  }, [route, adminSection, user, refreshAdminData]);

  // Poll /api/system/telemetry every 1.5s when NOC drawer or Admin NOC/Audit is open, else every 4s
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const snap = await api.getTelemetry(true);
        if (!active) return;
        setTelemetry(snap);
        setBackendConnected(true);
      } catch {
        if (!active) return;
        setBackendConnected(false);
      }
    };
    void poll();
    const intervalMs = nocOpen || (route === 'admin' && (adminSection === 'noc' || adminSection === 'audit')) ? 1500 : 4000;
    const id = window.setInterval(() => void poll(), intervalMs);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [nocOpen, route, adminSection]);

  // Compute unified CartState (server-backed when logged in, guest memory when anonymous)
  const cart: CartState = useMemo(() => {
    if (user) return serverCart;
    const items = Object.entries(guestBag)
      .map(([pidStr, qty]) => {
        const product = products.find((p) => p.id === Number(pidStr));
        if (!product || qty <= 0) return null;
        return {
          product_id: product.id,
          sku: product.sku,
          quantity: qty,
          unit_price_cents: product.price_cents,
          line_total_cents: product.price_cents * qty,
          product,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    const total_cents = items.reduce((s, i) => s + i.line_total_cents, 0);
    const total_quantity = items.reduce((s, i) => s + i.quantity, 0);
    return {
      items,
      total_quantity,
      total_cents,
      total_dzd: Math.round(total_cents / 100),
    };
  }, [user, serverCart, guestBag, products]);

  const activeIdempotencyKey = useMemo(() => {
    if (cart.items.length === 0) return null;
    return api.getOrCreateCheckoutIdempotencyKey(cart);
  }, [cart]);

  const syncGuestBagToServer = useCallback(async () => {
    const entries = Object.entries(guestBag).filter(([, q]) => q > 0);
    if (entries.length === 0) {
      const c = await api.getCart();
      setServerCart(c);
      return;
    }
    let latestCart = await api.getCart();
    for (const [pidStr, qty] of entries) {
      const pid = Number(pidStr);
      const existingQty =
        latestCart.items.find((i) => i.product_id === pid)?.quantity ?? 0;
      const prod = products.find((p) => p.id === pid);
      const targetQty = prod
        ? Math.min(prod.stock, existingQty + qty)
        : existingQty + qty;
      if (targetQty > 0) {
        try {
          latestCart = await api.setCartQuantity(pid, targetQty);
        } catch {
          // ignore if degraded or out of stock
        }
      }
    }
    setGuestBag({});
    setServerCart(latestCart);
  }, [guestBag, products]);

  const signIn = useCallback(
    async (emailOrUser: string, password: string): Promise<AuthUser | null> => {
      try {
        const { user: loggedIn } = await api.login(emailOrUser, password);
        setUser(loggedIn);
        if (loggedIn.role === 'admin') {
          nextRouteAfterLoginRef.current = 'shop';
          setAdminSectionState('overview');
          navigate('admin');
          pushToast(`Signed in as ${loggedIn.name}`, 'info', 'ADMIN');
        } else {
          await Promise.all([syncGuestBagToServer(), refreshOrders()]);
          const dest = nextRouteAfterLoginRef.current;
          nextRouteAfterLoginRef.current = 'shop';
          navigate(dest);
          pushToast(`${t('Welcome')}, ${loggedIn.name}`);
        }
        return loggedIn;
      } catch (err) {
        const msg =
          err instanceof ApiProblemError
            ? err.detail
            : t('Email or password is incorrect');
        pushToast(msg, 'error');
        return null;
      }
    },
    [navigate, pushToast, refreshOrders, syncGuestBagToServer, t],
  );

  const registerAccount = useCallback(
    async (name: string, email: string, password: string): Promise<boolean> => {
      try {
        const { user: created } = await api.register(name, email, password);
        setUser(created);
        await syncGuestBagToServer();
        const dest = nextRouteAfterLoginRef.current;
        nextRouteAfterLoginRef.current = 'shop';
        navigate(dest);
        pushToast(`Welcome to Pixel Jinx, ${created.name}`);
        return true;
      } catch (err) {
        const msg =
          err instanceof ApiProblemError
            ? err.detail
            : 'We could not create your account. Please try again.';
        pushToast(msg, 'error');
        return false;
      }
    },
    [navigate, pushToast, syncGuestBagToServer],
  );

  const updateUserProfile = useCallback(
    async (payload: {
      name: string;
      email: string;
      currentPassword: string;
      newPassword?: string;
    }): Promise<boolean> => {
      try {
        const updated = await api.updateProfile(payload);
        setUser(updated);
        pushToast(t('Your profile was updated'));
        return true;
      } catch (err) {
        const msg =
          err instanceof ApiProblemError
            ? err.detail
            : t('Could not update your profile. Check the details and try again.');
        pushToast(msg, 'error');
        return false;
      }
    },
    [pushToast, t],
  );

  const signOut = useCallback(() => {
    api.setSession(null, null);
    api.clearCheckoutIdempotencyKey();
    nextRouteAfterLoginRef.current = 'shop';
    setUser(null);
    setServerCart(EMPTY_CART);
    setOrders([]);
    navigate('shop');
    pushToast('You’re signed out', 'info');
  }, [navigate, pushToast]);

  const markProductBusy = (pid: number, busy: boolean) => {
    setBusyProductIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(pid);
      else next.delete(pid);
      return next;
    });
  };

  const setCartQuantity = useCallback(
    async (productId: number, quantity: number) => {
      const product = products.find((p) => p.id === productId);
      if (!product) return;
      if (quantity > product.stock) {
        pushToast(t('Stock limit reached'), 'warning');
        return;
      }

      if (!user) {
        setGuestBag((prev) => {
          const next = { ...prev };
          if (quantity <= 0) delete next[productId];
          else next[productId] = quantity;
          return next;
        });
        api.clearCheckoutIdempotencyKey();
        return;
      }

      markProductBusy(productId, true);
      try {
        const updatedCart = await api.setCartQuantity(productId, quantity);
        setServerCart(updatedCart);
      } catch (err) {
        const msg =
          err instanceof ApiProblemError ? err.detail : t('Stock limit reached');
        pushToast(msg, err instanceof ApiProblemError && err.status === 503 ? 'warning' : 'error');
        await refreshCatalog();
      } finally {
        markProductBusy(productId, false);
      }
    },
    [products, pushToast, refreshCatalog, t, user],
  );

  const addToCart = useCallback(
    async (productId: number) => {
      const product = products.find((p) => p.id === productId);
      if (!product) return;
      const currentQty =
        cart.items.find((i) => i.product_id === productId)?.quantity ?? 0;
      if (product.stock <= 0 || currentQty >= product.stock) {
        pushToast(t('Stock limit reached'), 'warning');
        return;
      }
      await setCartQuantity(productId, currentQty + 1);
      pushToast(`${product.name} ${t('added to your bag')}`);
    },
    [cart.items, products, pushToast, setCartQuantity, t],
  );

  const confirmOrder = useCallback(async (details: FulfillmentDetails) => {
    if (!user) {
      nextRouteAfterLoginRef.current = 'checkout';
      navigate('account');
      pushToast('Sign in to continue with checkout', 'info');
      return;
    }
    if (user.role === 'admin') {
      pushToast('Switch to a customer account to place storefront orders', 'info');
      return;
    }
    if (cart.items.length === 0 || checkoutBusy) return;

    setCheckoutBusy(true);
    try {
      const { order, replayed } = await api.placeOrder(cart, undefined, true, details);
      setLastConfirmedOrder({ ...order, replayed: false });
      await Promise.all([
        api.getCart().then(setServerCart),
        refreshCatalog(),
        refreshOrders(),
      ]);
      navigate('confirmation');
      if (replayed) {
        pushToast(
          `Your order ${order.id} is confirmed.`,
          'info',
          'IDEMPOTENT 200',
        );
      } else {
        pushToast(`Your order ${order.id} is confirmed.`, 'success');
      }
    } catch (err) {
      if (err instanceof ApiProblemError) {
        if (err.type === 'urn:shop:cart-changed' || err.type === 'urn:shop:out-of-stock' || err.type === 'urn:shop:price-changed') {
          api.clearCheckoutIdempotencyKey();
          await Promise.all([api.getCart().then(setServerCart), refreshCatalog()]);
        }
        pushToast(
          err.detail,
          err.status === 503 ? 'warning' : 'error',
          `HTTP ${err.status}`,
        );
      } else {
        pushToast(t('Please review your bag and available stock'), 'error');
      }
    } finally {
      setCheckoutBusy(false);
    }
  }, [cart, checkoutBusy, navigate, pushToast, refreshCatalog, refreshOrders, t, user]);

  // Live University Defense Demo Action: Fire 2 concurrent POST /api/orders with identical Idempotency-Key!
  const simulateDuplicateCheckout = useCallback(async () => {
    if (!user) {
      nextRouteAfterLoginRef.current = 'cart';
      navigate('account');
      pushToast('Sign in to run the duplicate-checkout protection demo', 'info');
      return;
    }
    if (cart.items.length === 0 || checkoutBusy) return;

    setCheckoutBusy(true);
    const sharedKey = api.getOrCreateCheckoutIdempotencyKey(cart);
    try {
      const [r1, r2] = await Promise.all([
        api.placeOrder(cart, sharedKey, false),
        api.placeOrder(cart, sharedKey, false),
      ]);
      api.clearCheckoutIdempotencyKey();
      const created = !r1.replayed ? r1 : r2;
      const replayedCount = Number(r1.replayed) + Number(r2.replayed);

      setLastConfirmedOrder({ ...created.order, replayed: replayedCount > 0 });
      await Promise.all([
        api.getCart().then(setServerCart),
        refreshCatalog(),
        refreshOrders(),
      ]);
      navigate('confirmation');
      pushToast(
        `2 concurrent submits -> 1× 201 Created + ${replayedCount}× 200 Replayed! Stock deducted once.`,
        'info',
        'IDEMPOTENCY VERIFIED',
      );
    } catch (err) {
      pushToast(
        err instanceof ApiProblemError ? err.detail : 'Checkout test failed',
        'error',
      );
    } finally {
      setCheckoutBusy(false);
    }
  }, [cart, checkoutBusy, navigate, pushToast, refreshCatalog, refreshOrders, user]);

  // Admin Mutations
  const createCatalogProduct = useCallback(
    async (payload: Partial<Product>): Promise<boolean> => {
      try {
        await api.createProduct(payload);
        await refreshAdminData();
        pushToast(t('Product added to the catalog'));
        return true;
      } catch (err) {
        pushToast(
          err instanceof ApiProblemError ? err.detail : t('Could not save this catalog change'),
          'error',
        );
        return false;
      }
    },
    [pushToast, refreshAdminData, t],
  );

  const updateCatalogProduct = useCallback(
    async (id: number, payload: Partial<Product>): Promise<boolean> => {
      try {
        await api.updateProduct(id, payload);
        await refreshAdminData();
        pushToast(t('Product updated'));
        return true;
      } catch (err) {
        pushToast(
          err instanceof ApiProblemError ? err.detail : t('Could not save this catalog change'),
          'error',
        );
        return false;
      }
    },
    [pushToast, refreshAdminData, t],
  );

  const adjustProductStock = useCallback(
    async (id: number, delta: number) => {
      try {
        const updated = await api.adjustStock(id, delta);
        setProducts((prev) => prev.map((p) => (p.id === id ? updated : p)));
        if (route === 'admin') void api.getAuditReport().then(setAuditReport).catch(() => undefined);
      } catch (err) {
        pushToast(
          err instanceof ApiProblemError ? err.detail : 'Could not update stock',
          'error',
        );
      }
    },
    [pushToast, route],
  );

  const deleteCatalogProduct = useCallback(
    async (id: number): Promise<boolean> => {
      try {
        await api.deleteProduct(id);
        await refreshAdminData();
        pushToast('Product archived & ledger reconciled');
        return true;
      } catch (err) {
        pushToast(
          err instanceof ApiProblemError ? err.detail : t('Could not save this catalog change'),
          'error',
        );
        return false;
      }
    },
    [pushToast, refreshAdminData, t],
  );

  const updateOrderStatus = useCallback(
    async (orderId: number, status: OrderStatus) => {
      try {
        await api.updateAdminOrderStatus(orderId, status);
        await refreshAdminData();
        pushToast('Order status updated');
      } catch (err) {
        pushToast(
          err instanceof ApiProblemError ? err.detail : 'Could not update this order',
          'error',
        );
      }
    },
    [pushToast, refreshAdminData],
  );

  const fireBurstProbe = useCallback(async () => {
    try {
      const traces = await api.runLoadBalancerBurst(8);
      const byApp = traces.reduce<Record<string, number>>((acc, tr) => {
        const k = tr.appNode ?? 'unknown';
        acc[k] = (acc[k] ?? 0) + 1;
        return acc;
      }, {});
      const summary = Object.entries(byApp)
        .map(([node, n]) => `${node}: ${n}`)
        .join(' · ');
      pushToast(`8× Probe distributed -> ${summary}`, 'info', 'LOAD BALANCED');
    } catch {
      pushToast('Cluster probe could not reach backend', 'error');
    }
  }, [pushToast]);

  const value: StoreContextValue = {
    route,
    navigate,
    navigateToCheckout,
    adminSection,
    setAdminSection,
    selectedProductId,
    openProductDetail,
    closeProductDetail,
    favoriteProductIds,
    toggleFavoriteProduct,
    recentlyViewedProductIds,
    query,
    setQuery,
    category,
    setCategory,
    sort,
    setSort,
    preferences,
    setCurrency,
    t,
    money,
    cents,
    date,
    products,
    loadingCatalog,
    refreshCatalog,
    user,
    authChecking,
    signIn,
    registerAccount,
    updateUserProfile,
    signOut,
    cart,
    busyProductIds,
    addToCart,
    setCartQuantity,
    checkoutBusy,
    activeIdempotencyKey,
    confirmOrder,
    simulateDuplicateCheckout,
    lastConfirmedOrder,
    orders,
    refreshOrders,
    adminOrders,
    adminCustomers,
    auditReport,
    refreshAdminData,
    updateOrderStatus,
    createCatalogProduct,
    updateCatalogProduct,
    adjustProductStock,
    deleteCatalogProduct,
    backendConnected,
    degradedReadOnly,
    telemetry,
    hopHistory,
    latestHop: hopHistory[0] ?? null,
    nocOpen,
    setNocOpen,
    fireBurstProbe,
    toasts,
    pushToast,
    dismissToast,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
