import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  Boxes,
  Download,
  ExternalLink,
  ImagePlus,
  Home,
  LogOut,
  MessageSquare,
  Newspaper,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Brand } from '../components/Brand';
import { AdminSupportInbox } from '../components/AdminSupportInbox';
import { AdminNewsManager } from '../components/AdminNewsManager';
import { PreferenceControls } from '../components/PreferenceControls';
import {
  AuditReconciliationView,
  HopPipelineCard,
  TopologyMatrixView,
} from '../components/NocDrawer';
import { useStore } from '../context/StoreContext';
import { exchangeRates } from '../services/preferences';
import { compressImage } from '../utils/image';
import type { AdminSection, Order, OrderStatus, Product, ProductDetails } from '../types';

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}> = [
  { id: 'overview', label: 'Overview', Icon: Home },
  { id: 'noc', label: 'Cluster & NOC', Icon: Activity, badge: 'LIVE' },
  { id: 'audit', label: 'Ledger & Audit', Icon: ShieldCheck, badge: 'SHA256' },
  { id: 'orders', label: 'Orders', Icon: ShoppingBag },
  { id: 'news', label: 'Storefront news', Icon: Newspaper },
  { id: 'inventory', label: 'Products & stock', Icon: Boxes },
  { id: 'customers', label: 'Customers', Icon: Users },
  { id: 'support', label: 'Support inbox', Icon: MessageSquare },
  { id: 'reports', label: 'Reports', Icon: BarChart3 },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

const NEXT_ORDER_STATUSES: Record<string, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refunded'],
  delivered: ['refunded'],
  cancelled: [],
  refunded: [],
};

function csvEscape(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function AdminPage() {
  const {
    user,
    adminSection,
    setAdminSection,
    navigate,
    signOut,
    products,
    adminOrders,
    adminCustomers,
    refreshAdminData,
    updateOrderStatus,
    createCatalogProduct,
    updateCatalogProduct,
    adjustProductStock,
    deleteCatalogProduct,
    degradedReadOnly,
    money,
    cents,
    date,
    pushToast,
    t,
  } = useStore();

  // Product modal editor state: false = closed, null = new product, Product = editing
  const [editorTarget, setEditorTarget] = useState<Product | null | false>(false);
  const [invQuery, setInvQuery] = useState('');
  const [orderQuery, setOrderQuery] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  if (!user || user.role !== 'admin') {
    return null;
  }

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAdminData();
    } finally {
      setRefreshing(false);
    }
  };

  const headings: Record<AdminSection, string> = {
    overview: t('Dashboard'),
    noc: 'Cluster & NOC Topology',
    audit: 'SHA-256 Ledger & Audit',
    orders: t('Orders'),
    news: t('Storefront news'),
    inventory: t('Products & stock'),
    customers: t('Customers'),
    support: t('Support inbox'),
    reports: t('Reports'),
    settings: t('Settings'),
  };

  const stockTotal = products.reduce((s, p) => s + p.stock, 0);
  const completedOrders = adminOrders.filter((order) => order.status === 'delivered');
  const totalRevenueCents = completedOrders.reduce((s, order) => s + order.total_cents, 0);
  const lowStockProducts = products.filter((p) => p.stock <= 5);

  // 7-day SVG chart series
  const chartData = useMemo(() => {
    const firstDay = new Date();
    firstDay.setHours(0, 0, 0, 0);
    firstDay.setDate(firstDay.getDate() - 6);
    const days = Array.from({ length: 7 }, (_, index) => {
      const d = new Date(firstDay);
      d.setDate(firstDay.getDate() + index);
      return { date: d, totalDzd: 0 };
    });
    for (const order of adminOrders.filter((item) => item.status === 'delivered')) {
      const d = new Date(order.createdAt);
      d.setHours(0, 0, 0, 0);
      const bucket = days.find((item) => item.date.getTime() === d.getTime());
      if (bucket) bucket.totalDzd += order.total;
    }
    const weeklyDzd = days.reduce((s, d) => s + d.totalDzd, 0);
    const maxVal = Math.max(...days.map((d) => d.totalDzd), 1000);
    const pts = days.map(
      (d, idx) => `${idx * 100},${142 - (d.totalDzd / maxVal) * 125}`,
    );
    const linePath = `M${pts.join(' L')}`;
    const fillPath = `${linePath} L600 150 L0 150 Z`;
    const axisLabel = (v: number) =>
      v >= 1000 ? `${Math.round(v / 1000)}k` : Math.round(v).toString();
    return { days, weeklyDzd, maxVal, linePath, fillPath, axisLabel };
  }, [adminOrders]);

  const filteredInventory = useMemo(() => {
    const q = invQuery.trim().toLowerCase();
    return products.filter((p) =>
      (!lowStockOnly || p.stock <= 5) &&
      (!q || `${p.name} ${p.sku} ${p.category} ${p.platform ?? ''}`.toLowerCase().includes(q)),
    );
  }, [products, invQuery, lowStockOnly]);

  const filteredOrders = useMemo(() => {
    const q = orderQuery.trim().toLowerCase();
    return adminOrders.filter((order) => {
      const matchesStatus = orderStatusFilter === 'all' || order.status === orderStatusFilter;
      const searchText = [
        order.id, order.customer.name, order.customer.email, order.status,
        order.fulfillment?.wilaya, order.fulfillment?.commune,
        ...order.items.map((item) => `${item.name} ${item.sku}`),
      ].join(' ').toLowerCase();
      return matchesStatus && (!q || searchText.includes(q));
    });
  }, [adminOrders, orderQuery, orderStatusFilter]);

  const downloadOrdersCsv = () => {
    const rows = [
      ['Order number', 'Customer', 'Email', 'Status', 'Total DZD', 'Placed at', 'Phone', 'Wilaya', 'Commune', 'Address', 'Delivery method', 'Products'],
      ...filteredOrders.map((order) => [
        order.order_number,
        order.customer.name,
        order.customer.email,
        order.status,
        String(order.total_cents / 100),
        order.createdAt,
        order.fulfillment?.phone ?? '',
        order.fulfillment?.wilaya ?? '',
        order.fulfillment?.commune ?? '',
        order.fulfillment?.address ?? '',
        order.fulfillment?.shipping_method ?? '',
        order.items.map((item) => `${item.sku} x${item.quantity}`).join('; '),
      ]),
    ];
    const csv = '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `pixel-jinx-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renderOrdersTable = (list: Order[]) =>
    list.length > 0 ? (
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>{t('ORDER ID')}</th>
              <th>{t('CUSTOMER')}</th>
              <th>{t('DATE')}</th>
              <th>{t('ITEMS')}</th>
              <th>{t('TOTAL')}</th>
              <th>APP NODE</th>
              <th>DB PRIMARY</th>
              <th>COMMIT WAL LSN</th>
              <th>{t('UPDATE STATUS')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((order) => (
              <tr key={order.id}>
                <td className="order-id">{order.id}</td>
                <td>
                  <span className="customer-cell">
                    <i>{order.customer.name.slice(0, 1).toUpperCase()}</i>
                    {order.customer.name}
                  </span>
                </td>
                <td>{date(order.createdAt)}</td>
                <td>
                  {order.items.reduce((sum, item) => sum + item.quantity, 0)}
                </td>
                <td className="price-cell">{cents(order.total_cents)}</td>
                <td className="font-mono text-purple-300">
                  {order.served_by ?? '—'}
                </td>
                <td className="font-mono text-cyan-300">
                  {order.accepted_by_db ?? '—'}
                </td>
                <td className="font-mono text-[#9d96a8]">
                  {order.commit_lsn ?? '—'}
                </td>
                <td>
                  <select
                    className="admin-order-status-select"
                    value={order.status}
                    disabled={degradedReadOnly || !order.numeric_id || (NEXT_ORDER_STATUSES[order.status] ?? []).length === 0}
                    onChange={(event) => {
                      if (order.numeric_id) void updateOrderStatus(order.numeric_id, event.target.value as OrderStatus);
                    }}
                    aria-label={t('Update status for ') + order.id}
                  >
                    <option value={order.status}>{t(order.status)}</option>
                    {(NEXT_ORDER_STATUSES[order.status] ?? []).map((status) => (
                      <option value={status} key={status}>{t(status)}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="admin-empty">
        <span>▤</span>
        <b>{t('No orders yet')}</b>
        <small>
          {t('Customer orders placed in the storefront will appear here.')}
        </small>
      </div>
    );

  return (
    <div className="admin-layout">
      <aside className="admin-sidebar">
        <div className="admin-brand-wrap">
          <Brand compact />
          <span className="admin-word">ADMIN</span>
        </div>

        <div className="sidebar-label">WORKSPACE</div>
        <nav className="admin-nav">
          {NAV_ITEMS.map(({ id, label, Icon, badge }) => (
            <button
              key={id}
              type="button"
              onClick={() => setAdminSection(id)}
              className={`admin-nav-item ${
                adminSection === id ? 'active' : ''
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(label)}</span>
              {badge && (
                <span className="ml-auto px-1.5 py-0.5 rounded bg-pink-500/15 border border-pink-400/30 font-mono text-[7px] text-pink-200">
                  {badge}
                </span>
              )}
              {id === 'orders' && adminOrders.filter((order) => ['pending', 'confirmed', 'preparing', 'shipped'].includes(order.status)).length > 0 && (
                <span className="admin-order-nav-count">{adminOrders.filter((order) => ['pending', 'confirmed', 'preparing', 'shipped'].includes(order.status)).length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <a
            href="#shop"
            className="store-preview-link inline-flex items-center gap-1.5"
            onClick={(e) => {
              e.preventDefault();
              navigate('shop');
            }}
          >
            <ExternalLink className="w-3 h-3" />
            {t('View storefront')}
          </a>
          <button
            type="button"
            onClick={signOut}
            className="admin-nav-item logout-link"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t('Sign out')}
          </button>
          <div className="admin-profile">
            <span className="admin-avatar">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <b>{user.name}</b>
              <small>{t('Store administrator')}</small>
            </span>
            <span className="profile-dots">···</span>
          </div>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-breadcrumb">
            <span>Pixel Jinx</span>
            <i>/</i>
            <b>{headings[adminSection]}</b>
          </div>
          <div className="admin-top-actions">
            <button
              type="button"
              onClick={handleRefresh}
              className="px-2.5 py-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-[9.5px] text-[#dcd6e4] cursor-pointer inline-flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`}
              />
              Sync DB
            </button>
            <PreferenceControls className="admin-preferences" />
            <span className="admin-top-divider" />
            <span className="admin-top-user">
              <b>{user.name}</b>
              <small>Administrator</small>
            </span>
            <span className="admin-avatar">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
          </div>
        </header>

        <main className="admin-content">
          {adminSection === 'overview' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">{t('Store at a glance').toUpperCase()}</div>
                  <h1>
                    Good day, {user.name.split(' ')[0]} <span>✦</span>
                  </h1>
                  <p>
                    Live distributed store telemetry backed by replicated
                    PostgreSQL 16 &amp; SHA-256 inventory ledger.
                  </p>
                </div>
                <div className="admin-date-chip">
                  ◷ &nbsp;
                  {new Date().toLocaleDateString(undefined, {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
              </div>

              <div className="admin-metrics">
                <article className="admin-metric">
                  <div>
                    <span>TOTAL REVENUE</span>
                    <i className="metric-icon pink">↗</i>
                  </div>
                  <strong>{cents(totalRevenueCents)}</strong>
                  <small>Across {adminOrders.length} customer orders</small>
                </article>
                <article className="admin-metric">
                  <div>
                    <span>ORDERS</span>
                    <i className="metric-icon violet">▤</i>
                  </div>
                  <strong>{adminOrders.length}</strong>
                  <small>Confirmed &amp; WAL-replicated</small>
                </article>
                <article className="admin-metric">
                  <div>
                    <span>PRODUCTS</span>
                    <i className="metric-icon blue">▦</i>
                  </div>
                  <strong>{products.length}</strong>
                  <small>{stockTotal} units across the catalog</small>
                </article>
                <article className="admin-metric">
                  <div>
                    <span>LOW STOCK</span>
                    <i className="metric-icon amber">!</i>
                  </div>
                  <strong>{lowStockProducts.length}</strong>
                  <small>
                    {lowStockProducts.length ? 'Needs a look' : 'All good'} · 5
                    units or less
                  </small>
                </article>
              </div>

              <div className="admin-overview-grid">
                <section className="admin-panel sales-panel">
                  <div className="admin-panel-heading">
                    <div>
                      <span className="eyebrow">ORDER ACTIVITY</span>
                      <h2>{t('Store performance')}</h2>
                    </div>
                    <span className="admin-select-tag">Last 7 days</span>
                  </div>
                  <div className="chart-summary">
                    <strong>{money(chartData.weeklyDzd)}</strong>
                    <span>Order value this week</span>
                  </div>
                  <div className="chart-area">
                    <div className="chart-ylabels">
                      <span>{chartData.axisLabel(chartData.maxVal)}</span>
                      <span>
                        {chartData.axisLabel((chartData.maxVal * 2) / 3)}
                      </span>
                      <span>{chartData.axisLabel(chartData.maxVal / 3)}</span>
                      <span>0</span>
                    </div>
                    <div className="chart-main">
                      <div className="chart-grid-lines">
                        <i />
                        <i />
                        <i />
                        <i />
                      </div>
                      <svg
                        viewBox="0 0 600 160"
                        preserveAspectRatio="none"
                        aria-label="Order value for the last seven days"
                      >
                        <defs>
                          <linearGradient
                            id="chart-fill"
                            x1="0"
                            x2="0"
                            y1="0"
                            y2="1"
                          >
                            <stop
                              offset="0"
                              stopColor="#e84d9f"
                              stopOpacity=".35"
                            />
                            <stop
                              offset="1"
                              stopColor="#e84d9f"
                              stopOpacity="0"
                            />
                          </linearGradient>
                        </defs>
                        <path
                          d={chartData.fillPath}
                          fill="url(#chart-fill)"
                        />
                        <motion.path
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          transition={{ duration: 0.7, ease: 'easeOut' }}
                          d={chartData.linePath}
                          fill="none"
                          stroke="#f05aa8"
                          strokeWidth="3"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                      <div className="chart-xlabels">
                        {chartData.days.map((d) => (
                          <span key={d.date.toISOString()}>
                            {d.date.toLocaleDateString(undefined, {
                              weekday: 'short',
                            })}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                <section className="admin-panel low-stock-panel">
                  <div className="admin-panel-heading">
                    <div>
                      <span className="eyebrow">INVENTORY ALERTS</span>
                      <h2>Low stock</h2>
                    </div>
                    <button
                      type="button"
                      className="admin-text-link"
                      onClick={() => setAdminSection('inventory')}
                    >
                      View all →
                    </button>
                  </div>
                  <div className="max-h-[210px] overflow-y-auto pr-1">
                    {lowStockProducts.length > 0 ? (
                      lowStockProducts.map((product) => (
                        <div key={product.id} className="low-stock-row">
                          <span
                            className={`inventory-icon ${product.theme} text-[10px] font-bold`}
                          >
                            {product.icon}
                          </span>
                          <span className="low-stock-copy">
                            <b>{product.name}</b>
                            <small>
                              {product.sku} · {t(product.category)}
                            </small>
                          </span>
                          <span
                            className={`low-stock-count ${
                              product.stock === 0 ? 'empty' : ''
                            }`}
                          >
                            {product.stock} left
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="no-alerts">
                        All products have healthy stock.
                      </div>
                    )}
                  </div>
                </section>
              </div>

              <section className="admin-panel recent-panel">
                <div className="admin-panel-heading">
                  <div>
                    <span className="eyebrow">LATEST ACTIVITY</span>
                    <h2>{t('Recent orders')}</h2>
                  </div>
                  <button
                    type="button"
                    className="admin-text-link"
                    onClick={() => setAdminSection('orders')}
                  >
                    All orders →
                  </button>
                </div>
                {renderOrdersTable(adminOrders.slice(0, 6))}
              </section>
            </>
          )}

          {adminSection === 'news' && <AdminNewsManager products={products} />}

          {adminSection === 'noc' && (
            <div className="space-y-4">
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">
                    3-ZONE NETWORK &amp; REPLICATION TOPOLOGY
                  </div>
                  <h1>
                    Cluster &amp; NOC <span>✦</span>
                  </h1>
                  <p>
                    Real-time Unicast VRRP VIP, HAProxy L7 pools, Express nodes,
                    and PostgreSQL 16 WAL streaming lag.
                  </p>
                </div>
              </div>
              <HopPipelineCard />
              <TopologyMatrixView />
            </div>
          )}

          {adminSection === 'audit' && (
            <div className="space-y-4">
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">
                    CRYPTOGRAPHIC INVENTORY &amp; ORDER RECONCILIATION
                  </div>
                  <h1>
                    SHA-256 Ledger &amp; Audit <span>✦</span>
                  </h1>
                  <p>
                    Mathematical verification of remaining stock, placed orders,
                    and double-entry SHA-256 hash chain.
                  </p>
                </div>
              </div>
              <AuditReconciliationView />
            </div>
          )}

          {adminSection === 'orders' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">FULFILMENT</div>
                  <h1>{t('Orders')}</h1>
                  <p>
                    Search customer orders, review delivery information, and update each order status.
                  </p>
                </div>
                <span className="admin-select-tag">
                  {filteredOrders.length} / {adminOrders.length} ORDERS
                </span>
              </div>
              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div>
                    <span className="eyebrow">ALL ORDERS</span>
                    <h2>Order list</h2>
                  </div>
                  <div className="admin-order-tools">
                    <input
                      type="search"
                      value={orderQuery}
                      onChange={(event) => setOrderQuery(event.target.value)}
                      placeholder={t('Search order, customer, product or location')}
                      aria-label={t('Search orders')}
                    />
                    <select value={orderStatusFilter} onChange={(event) => setOrderStatusFilter(event.target.value)} aria-label={t('Filter by status')}>
                      <option value="all">{t('All statuses')}</option>
                      {['pending', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled', 'refunded'].map((status) => <option key={status} value={status}>{t(status)}</option>)}
                    </select>
                    <button type="button" className="secondary-button" onClick={downloadOrdersCsv} disabled={filteredOrders.length === 0}>
                      <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
                    </button>
                  </div>
                </div>
                {renderOrdersTable(filteredOrders)}
              </section>
            </>
          )}

          {adminSection === 'inventory' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">CATALOG MANAGEMENT</div>
                  <h1>{t('Products & stock')}</h1>
                  <p>
                    Every stock adjustment appends a cryptographic SHA-256 entry
                    into <code className="font-mono">stock_ledger</code>.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <input
                    type="search"
                    value={invQuery}
                    onChange={(e) => setInvQuery(e.target.value)}
                    placeholder="Filter SKU or name…"
                    className="h-9 px-3 rounded-lg border border-white/15 bg-[#15141a] text-[10.5px] text-white outline-none focus:border-pink-400"
                  />
                  <button
                    type="button"
                    onClick={() => setLowStockOnly((value) => !value)}
                    className={`secondary-button ${lowStockOnly ? 'is-selected' : ''}`}
                    aria-pressed={lowStockOnly}
                  >
                    {t('Low stock')} ({lowStockProducts.length})
                  </button>
                  <button
                    type="button"
                    disabled={degradedReadOnly}
                    className="primary-button !min-h-[36px] !gap-2"
                    onClick={() => setEditorTarget(null)}
                  >
                    <Plus className="w-4 h-4" />
                    {t('Add product')}
                  </button>
                </div>
              </div>

              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div>
                    <span className="eyebrow">INVENTORY</span>
                    <h2>{t('Current catalog')}</h2>
                  </div>
                  <span className="inventory-edit-note">
                    {filteredInventory.length} items
                  </span>
                </div>

                <div className="admin-table-wrap">
                  <table className="admin-table inventory-table">
                    <thead>
                      <tr>
                        <th>{t('PRODUCT')}</th>
                        <th>{t('CATEGORY')}</th>
                        <th>{t('PLATFORM')}</th>
                        <th>{t('PRICE')}</th>
                        <th>{t('STOCK LEVEL')}</th>
                        <th>{t('MANAGE')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInventory.map((product) => (
                        <tr key={product.id}>
                          <td>
                            <span className="inventory-product">
                              {product.image ? (
                                <img
                                  className="inventory-photo"
                                  src={product.image}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <i
                                  className={`inventory-icon ${product.theme} text-[10px] font-bold`}
                                >
                                  {product.icon}
                                </i>
                              )}
                              <span>
                                <b>{product.name}</b>
                                <small>{product.sku}</small>
                              </span>
                            </span>
                          </td>
                          <td>{t(product.category)}</td>
                          <td>{product.platform ?? '—'}</td>
                          <td className="price-cell">{money(product.price)}</td>
                          <td>
                            <span
                              className={`stock-level ${
                                product.stock <= 5 ? 'low' : ''
                              }`}
                            >
                              <i />
                              {product.stock} units
                            </span>
                          </td>
                          <td>
                            <div className="product-admin-actions">
                              <span className="stock-actions">
                                <button
                                  type="button"
                                  disabled={
                                    degradedReadOnly || product.stock <= 0
                                  }
                                  onClick={() =>
                                    void adjustProductStock(product.id, -1)
                                  }
                                  aria-label="Decrease stock"
                                >
                                  −
                                </button>
                                <button
                                  type="button"
                                  disabled={degradedReadOnly}
                                  onClick={() =>
                                    void adjustProductStock(product.id, 1)
                                  }
                                  aria-label="Increase stock"
                                >
                                  +
                                </button>
                              </span>
                              <button
                                type="button"
                                className="table-action"
                                disabled={degradedReadOnly}
                                onClick={() => setEditorTarget(product)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="table-action delete"
                                disabled={degradedReadOnly}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Archive “${product.name}” (${product.sku}) and reconcile remaining stock to 0?`,
                                    )
                                  ) {
                                    void deleteCatalogProduct(product.id);
                                  }
                                }}
                              >
                                {t('Remove')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {adminSection === 'customers' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">CUSTOMER DIRECTORY</div>
                  <h1>{t('Customers')}</h1>
                  <p>Customer accounts and confirmed order activity.</p>
                </div>
              </div>
              <section className="admin-panel">
                <div className="admin-panel-heading">
                  <div>
                    <span className="eyebrow">ORDERING CUSTOMERS</span>
                    <h2>Customer list</h2>
                  </div>
                </div>
                {adminCustomers.length > 0 ? (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>{t('CUSTOMER')}</th>
                          <th>EMAIL</th>
                          <th>USERNAME</th>
                          <th>ORDERS</th>
                          <th>TOTAL SPENT</th>
                          <th>LAST ORDER</th>
                        </tr>
                      </thead>
                      <tbody>
                        {adminCustomers.map((c) => (
                          <tr key={c.id}>
                            <td>
                              <span className="customer-cell">
                                <i>{c.name.slice(0, 1).toUpperCase()}</i>
                                {c.name}
                              </span>
                            </td>
                            <td>{c.email}</td>
                            <td className="font-mono text-purple-300">
                              {c.username}
                            </td>
                            <td>{c.order_count}</td>
                            <td className="price-cell">
                              {cents(c.total_spent_cents)}
                            </td>
                            <td>
                              {c.latest_order_at
                                ? date(c.latest_order_at)
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="admin-empty">
                    <span>♙</span>
                    <b>{t('No customer orders yet')}</b>
                    <small>
                      {t(
                        'Customer records appear here after they place an order.',
                      )}
                    </small>
                  </div>
                )}
              </section>
            </>
          )}

          {adminSection === 'support' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">CUSTOMER CARE</div>
                  <h1>{t('Support inbox')}</h1>
                  <p>{t('Respond to product questions and order issues.')}</p>
                </div>
              </div>
              <section className="admin-panel"><AdminSupportInbox /></section>
            </>
          )}

          {adminSection === 'reports' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">INSIGHTS / REPORTS</div>
                  <h1>Store reports</h1>
                  <p>Review order activity and catalog performance.</p>
                </div>
                <span className="admin-select-tag">ALL TIME</span>
              </div>

              {(() => {
                const units = completedOrders.reduce(
                  (sum, o) =>
                    sum + o.items.reduce((n, it) => n + it.quantity, 0),
                  0,
                );
                const top = products
                  .map((product) => ({
                    product,
                    sold: completedOrders.reduce(
                      (sum, o) =>
                        sum +
                        (o.items.find((i) => i.product_id === product.id)
                          ?.quantity ?? 0),
                      0,
                    ),
                  }))
                  .sort((a, b) => b.sold - a.sold)[0];

                return (
                  <>
                    <div className="report-cards">
                      <article>
                        <span>DELIVERED ORDER VALUE</span>
                        <strong>{cents(totalRevenueCents)}</strong>
                        <small>
                          Across {completedOrders.length} delivered orders
                        </small>
                      </article>
                      <article>
                        <span>UNITS SOLD</span>
                        <strong>{units}</strong>
                        <small>Across delivered orders</small>
                      </article>
                      <article>
                        <span>TOP PRODUCT</span>
                        <strong>
                          {top?.sold ? top.product.name : '—'}
                        </strong>
                        <small>
                          {top?.sold
                            ? `${top.sold} units recorded`
                            : 'No product orders yet'}
                        </small>
                      </article>
                    </div>

                    <section className="admin-panel report-breakdown">
                      <div className="admin-panel-heading">
                        <div>
                          <span className="eyebrow">CATALOG</span>
                          <h2>Products by category</h2>
                        </div>
                      </div>
                      {Array.from(
                        new Set(products.map((p) => p.category)),
                      ).map((cat) => {
                        const count = products.filter(
                          (p) => p.category === cat,
                        ).length;
                        const pct = Math.round(
                          (count / Math.max(products.length, 1)) * 100,
                        );
                        return (
                          <div key={cat} className="category-bar-row">
                            <span>{t(cat)}</span>
                            <div>
                              <i style={{ width: `${pct}%` }} />
                            </div>
                            <b>{count}</b>
                          </div>
                        );
                      })}
                    </section>
                  </>
                );
              })()}
            </>
          )}

          {adminSection === 'settings' && (
            <>
              <div className="admin-welcome-row">
                <div>
                  <div className="eyebrow">PREFERENCES &amp; STANDARDS</div>
                  <h1>{t('Settings')}</h1>
                  <p>{t('Admin profile and storefront preferences.')}</p>
                </div>
              </div>
              <section className="admin-panel settings-card">
                <div className="settings-heading">
                  <span className="admin-avatar large">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <h2>{t('Administrator profile')}</h2>
                    <p>{t('Store administrator')}</p>
                  </div>
                </div>
                <div className="setting-line">
                  <span>
                    <b>{t('Display name')}</b>
                    <small>Your name in the dashboard.</small>
                  </span>
                  <strong>{user.name}</strong>
                </div>
                <div className="setting-line">
                  <span>
                    <b>{t('Email address')}</b>
                    <small>Your account email.</small>
                  </span>
                  <strong>{user.email}</strong>
                </div>
                <div className="setting-line">
                  <span>
                    <b>{t('Store currency')}</b>
                    <small>{t('Prices displayed to shoppers.')}</small>
                  </span>
                  <strong>DZD (canonical integer centimes), USD, EUR</strong>
                </div>
                <div className="setting-line">
                  <span>
                    <b>IETF &amp; Wire Standards</b>
                    <small>OpenAPI 3.1, RFC 9457 Problem Details, OpenMetrics.</small>
                  </span>
                  <div className="flex items-center gap-3 font-mono text-[9px]">
                    <a
                      href="/api/openapi.json"
                      target="_blank"
                      rel="noreferrer"
                      className="text-pink-300 hover:underline"
                    >
                      /api/openapi.json ↗
                    </a>
                    <a
                      href="/metrics"
                      target="_blank"
                      rel="noreferrer"
                      className="text-purple-300 hover:underline"
                    >
                      /metrics ↗
                    </a>
                  </div>
                </div>
                <p className="exchange-rate-note">
                  Display conversion reference: Bank of Algeria rates published{' '}
                  {exchangeRates.asOf}.{' '}
                  <a
                    href={exchangeRates.source}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View current rates
                  </a>
                  . Values are for display only.
                </p>
              </section>
            </>
          )}
        </main>

        <footer className="admin-footer">
          PIXEL JINX ADMIN{' '}
          <span>Distributed Systems &amp; Network Administration Workspace</span>
        </footer>
      </div>

      {/* Product Editor Modal */}
      <AnimatePresence>
        {editorTarget !== false && (
          <ProductEditorModal
            product={editorTarget}
            products={products}
            onClose={() => setEditorTarget(false)}
            onSave={async (payload) => {
              const ok = editorTarget
                ? await updateCatalogProduct(editorTarget.id, payload)
                : await createCatalogProduct(payload);
              if (ok) setEditorTarget(false);
            }}
            onToast={pushToast}
            t={t}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ProductEditorModal({
  product,
  products,
  onClose,
  onSave,
  onToast,
  t,
}: {
  product: Product | null;
  products: Product[];
  onClose: () => void;
  onSave: (payload: Partial<Product>) => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'warning' | 'error' | 'info') => void;
  t: (s: string) => string;
}) {
  const editing = product !== null;
  const [name, setName] = useState(product?.name ?? '');
  const [category, setCategory] = useState(product?.category ?? 'Games');
  const [platform, setPlatform] = useState(product?.platform ?? '');
  const [price, setPrice] = useState(String(product?.price ?? 1000));
  const [previousPrice, setPreviousPrice] = useState(
    product?.previousPrice ? String(product.previousPrice) : '',
  );
  const [stock, setStock] = useState(String(product?.stock ?? 1));
  const [rating, setRating] = useState(String(product?.rating ?? 4.8));
  const [tag, setTag] = useState(product?.tag ?? 'NEW');
  const [icon, setIcon] = useState(product?.icon ?? '✦');
  const [description, setDescription] = useState(product?.description ?? '');
  const [sourceUrl, setSourceUrl] = useState(product?.sourceUrl ?? '');
  const [images, setImages] = useState<string[]>(() =>
    product?.images?.length ? product.images : product?.image ? [product.image] : [],
  );
  const [newImageUrl, setNewImageUrl] = useState('');
  const [details, setDetails] = useState<ProductDetails>(product?.details ?? {});
  const [saving, setSaving] = useState(false);

  const previewSrc = images[0];
  const imageUrl = previewSrc && !previewSrc.startsWith('data:image/') ? previewSrc : '';
  const setImageUrl = (value: string) => setImages((current) => value ? [value, ...current.slice(1)] : current.slice(1));
  const setUploadedDataUrl = (_value: undefined) => undefined;

  const categories = useMemo(
    () => [
      ...new Set([
        ...products.map((p) => p.category),
        'Games',
        'Gift Cards',
        'Accessories',
        'Audio',
        'PC & Computing',
        'Wearables',
        'Cameras',
      ]),
    ],
    [products],
  );

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    if (images.length + files.length > 5) {
      onToast('A product can have up to five photos', 'error');
      return;
    }
    try {
      const compressedImages: string[] = [];
      for (const file of files) {
        const compressed = await compressImage(file);
        if (compressed.length > 900_000) {
          throw new Error('A compressed photo is still too large. Choose a smaller image.');
        }
        compressedImages.push(compressed);
      }
      if ([...images, ...compressedImages].reduce((total, image) => total + image.length, 0) > 3_300_000) {
        throw new Error('The combined product photos are too large. Remove a photo or choose smaller images.');
      }
      setImages((current) => [...current, ...compressedImages]);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Could not load those photos',
        'error',
      );
    }
  };

  const addImageUrl = () => {
    const value = newImageUrl.trim();
    if (!value) return;
    if (images.length >= 5) {
      onToast('A product can have up to five photos', 'error');
      return;
    }
    if (!/^(https?:\/\/|\/|\.\/)/i.test(value)) {
      onToast('Enter a valid image URL', 'error');
      return;
    }
    setImages((current) => [...current, value]);
    setNewImageUrl('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalImages = images.map((image) => image.trim()).filter(Boolean);
    if (
      finalImages.length > 5 ||
      finalImages.some((image) => !/^(https?:\/\/|\/|\.\/|data:image\/)/i.test(image) || image.length > 900_000) ||
      finalImages.reduce((total, image) => total + image.length, 0) > 3_300_000
    ) {
      onToast('Check the product photos. Use up to five image URLs or compressed uploads.', 'error');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        category: category.trim(),
        platform: platform.trim() || undefined,
        price: Number(price),
        previousPrice: Number(previousPrice) > 0 ? Number(previousPrice) : undefined,
        stock: Number(stock),
        rating: Number(rating),
        tag: tag.trim() || 'NEW',
        icon: icon.trim() || '✦',
        theme: product?.theme,
        description: description.trim(),
        image: finalImages[0],
        images: finalImages,
        details,
        sourceUrl: /^https?:\/\//i.test(sourceUrl.trim())
          ? sourceUrl.trim()
          : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="product-editor-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.section
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 12 }}
        className="product-editor"
        role="dialog"
        aria-modal="true"
      >
        <div className="editor-heading">
          <div>
            <div className="eyebrow">CATALOG MANAGEMENT</div>
            <h2>{editing ? t('Edit product') : t('Add product')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="editor-close grid place-items-center"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="product-form">
          <div className="editor-form-grid">
            <label>
              {t('Product name')}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
                placeholder="Enter product name"
              />
            </label>
            <label>
              {t('Category')}
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                list="product-categories"
                required
              />
              <datalist id="product-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label>
              {t('Platform or type')}
              <input
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                placeholder="PC, PS5, Digital…"
              />
            </label>
            <label>
              {t('Price (DZD)')}
              <input
                type="number"
                min="1"
                step="1"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </label>
            <label>
              {t('Previous price (DZD)')}
              <input
                type="number"
                min="0"
                step="1"
                value={previousPrice}
                onChange={(e) => setPreviousPrice(e.target.value)}
                placeholder={t('Optional')}
              />
            </label>
            <label>
              {t('Available stock')}
              <input
                type="number"
                min="0"
                step="1"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                required
              />
            </label>
            <label>
              {t('Rating (0–5)')}
              <input
                type="number"
                min="0"
                max="5"
                step="0.1"
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                required
              />
            </label>
            <label>
              {t('Badge')}
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                maxLength={24}
              />
            </label>
            <label>
              {t('Card icon')}
              <input
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                maxLength={6}
              />
            </label>
          </div>

          <label className="editor-description">
            {t('Description')}
            <textarea
              rows={4}
              maxLength={1000}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('Describe the product for shoppers')}
            />
          </label>

          <div className="editor-form-grid editor-product-details">
            <label>
              {t('Edition')}
              <input value={details.edition ?? ''} onChange={(e) => setDetails((current) => ({ ...current, edition: e.target.value }))} maxLength={120} placeholder={t('Standard, Deluxe, Collector')} />
            </label>
            <label>
              {t('Region compatibility')}
              <input value={details.region ?? ''} onChange={(e) => setDetails((current) => ({ ...current, region: e.target.value }))} maxLength={120} placeholder={t('Global, Europe, Algeria')} />
            </label>
            <label>
              {t('Condition')}
              <input value={details.condition ?? ''} onChange={(e) => setDetails((current) => ({ ...current, condition: e.target.value }))} maxLength={80} placeholder={t('New, sealed, digital')} />
            </label>
            <label>
              {t('Warranty')}
              <input value={details.warranty ?? ''} onChange={(e) => setDetails((current) => ({ ...current, warranty: e.target.value }))} maxLength={160} placeholder={t('Warranty details')} />
            </label>
            <label>
              {t('Returns information')}
              <input value={details.returns ?? ''} onChange={(e) => setDetails((current) => ({ ...current, returns: e.target.value }))} maxLength={160} placeholder={t('Return conditions')} />
            </label>
          </div>

          <label className="source-url-field">
            {t('Product information source URL')}
            <input
              type="url"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://manufacturer-or-publisher.com/product"
            />
          </label>

          <section className="editor-gallery" aria-label={t('Product photos')}>
            <div className="editor-gallery-heading">
              <div><strong>{t('Product photos')}</strong><small>{t('The first photo is the cover. Add up to five photos.')}</small></div>
              <label className="upload-control">
                <ImagePlus className="w-3.5 h-3.5" /> {t('Upload photos')}
                <input type="file" accept="image/*" multiple onChange={handleFile} />
              </label>
            </div>
            {images.length > 0 ? (
              <div className="editor-gallery-grid">
                {images.map((image, index) => (
                  <div className="editor-gallery-item" key={`${index}-${image.slice(0, 32)}`}>
                    <img src={image} alt={`${t('Product photo')} ${index + 1}`} />
                    <span>{index === 0 ? t('Cover') : `${t('Photo')} ${index + 1}`}</span>
                    <button type="button" onClick={() => setImages((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`${t('Remove photo')} ${index + 1}`} title={t('Remove photo')}><Trash2 className="w-3.5 h-3.5" /></button>
                    {index > 0 && <button type="button" onClick={() => setImages((current) => [current[index], ...current.filter((_, itemIndex) => itemIndex !== index)])}>{t('Make cover')}</button>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="editor-gallery-empty">{t('No photos added yet. Add a clear product image.')}</p>
            )}
            <div className="editor-gallery-url">
              <input type="url" value={newImageUrl} onChange={(e) => setNewImageUrl(e.target.value)} placeholder={t('Paste an image URL')} />
              <button type="button" className="secondary-button" onClick={addImageUrl}><Plus className="w-3.5 h-3.5" /> {t('Add image URL')}</button>
            </div>
          </section>

          <div className="editor-photo-row" hidden>
            <div className="photo-preview">
              {previewSrc ? (
                <img src={previewSrc} alt="Product preview" />
              ) : (
                <span>{icon || '✦'}</span>
              )}
            </div>
            <div className="photo-fields">
              <label>
                {t('Product photo URL')}
                <input
                  type="text"
                  value={imageUrl}
                  onChange={(e) => {
                    setUploadedDataUrl(undefined);
                    setImageUrl(e.target.value);
                  }}
                  placeholder={t('Paste an image URL or upload a photo')}
                />
              </label>
              <div className="photo-control-row">
                <label className="upload-control">
                  {t('Upload a photo')}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFile}
                  />
                </label>
                <button
                  type="button"
                  className="table-action delete"
                  onClick={() => {
                    setUploadedDataUrl(undefined);
                    setImageUrl('');
                  }}
                >
                  {t('Remove photo')}
                </button>
              </div>
              <small>{t('Use a square product image for the best fit.')}</small>
            </div>
          </div>

          <div className="editor-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={onClose}
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="primary-button"
            >
              {saving
                ? 'Saving…'
                : editing
                  ? t('Save changes')
                  : t('Add product')}{' '}
              <span>→</span>
            </button>
          </div>
        </form>
      </motion.section>
    </motion.div>
  );
}
