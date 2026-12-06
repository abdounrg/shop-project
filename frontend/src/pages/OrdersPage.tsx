import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { CircleHelp, Cpu, Database, GitCommitHorizontal } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function OrdersPage() {
  const { user, orders, refreshOrders, navigate, cents, date, t } = useStore();

  useEffect(() => {
    if (user) {
      void refreshOrders();
    }
  }, [user, refreshOrders]);

  if (!user) {
    return (
      <main className="page-shell">
        <div className="page-heading">
          <div>
            <div className="eyebrow">ORDER HISTORY</div>
            <h1>Your orders</h1>
            <p>Sign in to view orders placed with your account.</p>
          </div>
        </div>
        <div className="empty-state">
          <span>↗</span>
          <h3>Sign in to continue</h3>
          <p>Your order history is linked to your account.</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => navigate('account')}
          >
            {t('Sign in')} <span>→</span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ORDER HISTORY</div>
          <h1>Your orders</h1>
          <p>Welcome back, {user.name}. Here’s what you’ve ordered.</p>
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => navigate('shop')}
        >
          ← Back to shop
        </button>
      </div>

      {orders.length > 0 ? (
        <div className="orders-list">
          {orders.map((order, idx) => (
            <motion.article
              key={order.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(idx * 0.04, 0.25) }}
              className="order-card"
            >
              <div className="order-card-head">
                <div>
                  <span className="muted-label">{t('ORDER PLACED')}</span>
                  <strong>{date(order.createdAt)}</strong>
                </div>
                <div>
                  <span className="muted-label">{t('ORDER NUMBER')}</span>
                  <strong className="mono text-pink-300">{order.id}</strong>
                </div>
                <div>
                  <span className="muted-label">{t('TOTAL')}</span>
                  <strong>{cents(order.total_cents)}</strong>
                </div>
                <span className="status-pill ml-auto">
                  <i /> {t(order.status)}
                </span>
              </div>

              {order.status_history && order.status_history.length > 0 && (
                <ol className="order-status-timeline" aria-label={t('Order status updates')}>
                  {order.status_history.map((event, eventIndex) => (
                    <li className={eventIndex === order.status_history!.length - 1 ? 'is-current' : ''} key={event.status + event.created_at}>
                      <span className="order-timeline-dot" />
                      <span><strong>{t(event.status)}</strong><small>{event.message}</small></span>
                      <time>{date(event.created_at)}</time>
                    </li>
                  ))}
                </ol>
              )}

              {order.fulfillment?.wilaya && (
                <div className="order-delivery-summary">
                  <span className="muted-label">{t('DELIVERY TO')}</span>
                  <strong>{order.fulfillment.commune}, {order.fulfillment.wilaya}</strong>
                  <small>{order.fulfillment.phone} · {t('Cash on delivery')}</small>
                </div>
              )}

              <div className="order-card-body">
                {order.items.map((item) => (
                  <div key={`${order.id}-${item.productId}`} className="order-product">
                    <span className="order-emoji text-[10px] font-bold">
                      {item.icon}
                    </span>
                    <span>{item.name}</span>
                    <code className="text-[9px] font-mono text-[#7c7686]">
                      {item.sku}
                    </code>
                    <b>× {item.quantity}</b>
                  </div>
                ))}
              </div>

              <div className="order-support-action">
                <button type="button" className="text-button" onClick={() => {
                  sessionStorage.setItem('pixel-jinx:support-order', order.order_number);
                  navigate('support');
                }}>
                  <CircleHelp className="w-3.5 h-3.5" /> {t('Report an order issue')}
                </button>
              </div>

              {(order.served_by || order.accepted_by_db || order.commit_lsn) && (
                <div className="customer-order-provenance px-4 py-2 border-t border-white/5 bg-black/25 flex flex-wrap items-center gap-2 text-[9.5px] font-mono text-[#9d96a8]">
                  {order.served_by && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-500/10 border border-purple-400/20 text-purple-200">
                      <Cpu className="w-3 h-3" />
                      Served by: {order.served_by}
                    </span>
                  )}
                  {order.accepted_by_db && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-400/20 text-cyan-200">
                      <Database className="w-3 h-3" />
                      DB Primary: {order.accepted_by_db}
                    </span>
                  )}
                  {order.commit_lsn && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-pink-500/10 border border-pink-400/20 text-pink-200">
                      <GitCommitHorizontal className="w-3 h-3" />
                      WAL LSN: {order.commit_lsn}
                    </span>
                  )}
                </div>
              )}
            </motion.article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <span>↗</span>
          <h3>{t('No orders yet')}</h3>
          <p>{t('Orders you place will appear here.')}</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => navigate('shop')}
          >
            Browse the collection <span>→</span>
          </button>
        </div>
      )}
    </main>
  );
}
