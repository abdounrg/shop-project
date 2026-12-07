import { motion } from 'framer-motion';
import { Check, Cpu, Database, GitCommitHorizontal } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function ConfirmationPage() {
  const { lastConfirmedOrder, orders, navigate, cents, t } = useStore();
  const order = lastConfirmedOrder ?? orders[0] ?? null;

  if (!order) {
    return (
      <main className="page-shell">
        <div className="empty-state">
          <h3>No recent order to show</h3>
          <button
            type="button"
            className="primary-button"
            onClick={() => navigate('shop')}
          >
            Return to shop <span>→</span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="confirmation-shell">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 20, delay: 0.08 }}
        className="confirmation-check"
      >
        <Check className="w-6 h-6" />
      </motion.div>

      <div className="eyebrow">{t('ORDER RECEIVED')}</div>
      <h1>
        {t('That’s a ')}
        <span>{t('good choice.')}</span>
      </h1>
      <p>
        {t('Your order ')}
        <strong>{order.id}</strong>
        {t(' has been recorded.')}
      </p>

      <div className="confirmation-card">
        <div className="confirmation-row">
          <span>{t('Order number')}</span>
          <strong className="mono">{order.id}</strong>
        </div>
        <div className="confirmation-row">
          <span>{t('Items')}</span>
          <strong>
            {order.items.reduce((n, item) => n + item.quantity, 0)}
          </strong>
        </div>
        <div className="confirmation-row">
          <span>{t('Items subtotal')}</span>
          <strong>{cents(order.total_cents)}</strong>
        </div>
        <div className="confirmation-row">
          <span>{t('Status')}</span>
          <span className="status-pill">
            <i /> {t(order.status)}
            {order.replayed ? ' · Idempotent Replay Protected' : ''}
          </span>
        </div>
        {order.fulfillment && (
          <>
            <div className="confirmation-row">
              <span>{t('Delivery address')}</span>
              <strong>{order.fulfillment.address}, {order.fulfillment.commune}, {order.fulfillment.wilaya}</strong>
            </div>
            <div className="confirmation-row">
              <span>{t('Payment')}</span>
              <strong>{t('Cash on delivery')}</strong>
            </div>
            <div className="confirmation-row">
              <span>{t('Estimated delivery fee')}</span>
              <strong>
                {typeof order.fulfillment.delivery_fee_cents === 'number'
                  ? cents(order.fulfillment.delivery_fee_cents)
                  : t('Not recorded')}
              </strong>
            </div>
            {typeof order.fulfillment.delivery_fee_cents === 'number' && (
              <div className="confirmation-row">
                <span>{t('Estimated total due at delivery')}</span>
                <strong>
                  {cents(order.total_cents + order.fulfillment.delivery_fee_cents)}
                </strong>
              </div>
            )}
            <div className="confirmation-row">
              <span>{t('Delivery estimate note')}</span>
              <strong>{t(order.fulfillment.delivery_fee_note)}</strong>
            </div>
          </>
        )}
        {order.served_by && (
          <div className="confirmation-row confirmation-technical">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="w-3 h-3 text-purple-400" />
              Served by App Node
            </span>
            <strong className="mono text-purple-300">{order.served_by}</strong>
          </div>
        )}
        {order.accepted_by_db && (
          <div className="confirmation-row confirmation-technical">
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3 h-3 text-cyan-400" />
              Primary DB Node
            </span>
            <strong className="mono text-cyan-300">
              {order.accepted_by_db}
            </strong>
          </div>
        )}
        {order.commit_lsn && (
          <div className="confirmation-row confirmation-technical">
            <span className="inline-flex items-center gap-1.5">
              <GitCommitHorizontal className="w-3 h-3 text-pink-400" />
              PostgreSQL Commit WAL LSN
            </span>
            <strong className="mono text-pink-300">{order.commit_lsn}</strong>
          </div>
        )}
      </div>

      <div className="confirmation-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => navigate('orders')}
        >
          {t('View my orders ')}
          <span>→</span>
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => navigate('shop')}
        >
          {t('Continue browsing')}
        </button>
      </div>
    </main>
  );
}
