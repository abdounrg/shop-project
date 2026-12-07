import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function CartPage() {
  const {
    cart,
    navigate,
    navigateToCheckout,
    setCartQuantity,
    busyProductIds,
    checkoutBusy,
    degradedReadOnly,
    cents,
    t,
  } = useStore();

  return (
    <main className="page-shell">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR SELECTION</div>
          <h1>{t('Shopping bag')}</h1>
          <p>
            {cart.total_quantity}{' '}
            {cart.total_quantity === 1 ? 'item' : 'items'} waiting for you
          </p>
        </div>
        <button
          type="button"
          className="text-button inline-flex items-center gap-1.5"
          onClick={() => navigate('shop')}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Continue shopping
        </button>
      </div>

      {cart.items.length > 0 ? (
        <div className="cart-layout">
          <section className="cart-items">
            <AnimatePresence initial={false}>
              {cart.items.map((row) => {
                const { product, quantity } = row;
                const isBusy = busyProductIds.has(product.id);
                return (
                  <motion.article
                    key={product.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -18 }}
                    className="cart-row"
                  >
                    <div className={`mini-art ${product.theme} overflow-hidden relative`}>
                      {product.image ? (
                        <img
                          src={product.image}
                          alt={product.name}
                          className="w-full h-full object-contain p-1.5"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : (
                        <span className="text-[16px] font-bold">{product.icon}</span>
                      )}
                    </div>

                    <div className="cart-item-copy">
                      <span className="muted-label">
                        {t(product.category)} · {product.sku}
                      </span>
                      <h3>{product.name}</h3>
                      <span className="stock-note">
                        {product.stock} {t('available')}
                      </span>
                    </div>

                    <div className="quantity-control">
                      <button
                        type="button"
                        disabled={isBusy || degradedReadOnly}
                        onClick={() =>
                          void setCartQuantity(product.id, quantity - 1)
                        }
                        aria-label="Decrease quantity"
                        className="grid place-items-center disabled:opacity-40"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono">
                        {isBusy ? '…' : quantity}
                      </span>
                      <button
                        type="button"
                        disabled={
                          isBusy ||
                          degradedReadOnly ||
                          quantity >= product.stock
                        }
                        onClick={() =>
                          void setCartQuantity(product.id, quantity + 1)
                        }
                        aria-label="Increase quantity"
                        className="grid place-items-center disabled:opacity-40"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    <strong className="line-price">
                      {cents(row.line_total_cents)}
                    </strong>

                    <button
                      type="button"
                      disabled={isBusy || degradedReadOnly}
                      className="remove-button grid place-items-center disabled:opacity-40"
                      onClick={() => void setCartQuantity(product.id, 0)}
                      aria-label={`Remove ${product.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </section>

          <aside className="summary-card space-y-3">
            <div>
              <div className="eyebrow">{t('ORDER SUMMARY')}</div>
              <h2>{t('Almost yours.')}</h2>
            </div>

            <div className="summary-line">
              <span>{t('Subtotal')}</span>
              <span>{cents(cart.total_cents)}</span>
            </div>
            <div className="summary-line">
              <span>{t('Delivery fee')}</span>
              <span className="free-label">{t('Calculated after selecting wilaya')}</span>
            </div>
            <div className="summary-line summary-total">
              <span>{t('Items subtotal')}</span>
              <strong>{cents(cart.total_cents)}</strong>
            </div>

            <p className="checkout-note">
              {degradedReadOnly
                ? 'Primary database is offline (Read-Only Failover Mode). Promote Hot Standby to resume order confirmation.'
                : t(
                    'Your order details will be reviewed before confirmation.',
                  )}
            </p>

            <motion.button
              type="button"
              whileHover={
                checkoutBusy || degradedReadOnly ? undefined : { scale: 1.015 }
              }
              whileTap={
                checkoutBusy || degradedReadOnly ? undefined : { scale: 0.98 }
              }
              disabled={checkoutBusy || degradedReadOnly}
              onClick={navigateToCheckout}
              className={`primary-button full-width ${
                checkoutBusy || degradedReadOnly
                  ? 'opacity-55 !cursor-not-allowed'
                  : ''
              }`}
            >
              {checkoutBusy ? (
                <>
                  Confirming atomic transaction…
                  <Loader2 className="w-4 h-4 animate-spin" />
                </>
              ) : (
                <>
                  {t('Continue to checkout ')}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </motion.button>

            <div className="secure-note flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('Order details are kept with your account')}</span>
            </div>
          </aside>
        </div>
      ) : (
        <div className="empty-state cart-empty">
          <span>＋</span>
          <h3>{t('Your bag is taking a break')}</h3>
          <p>
            {t('Add something from the collection and it’ll show up here.')}
          </p>
          <button
            type="button"
            className="primary-button"
            onClick={() => navigate('shop')}
          >
            {t('Browse products')} <span>→</span>
          </button>
        </div>
      )}
    </main>
  );
}
