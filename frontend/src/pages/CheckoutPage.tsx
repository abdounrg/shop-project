import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, MapPin, ShieldCheck, Truck } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { communesByWilaya, wilayas } from '../data/locations';
import { api, ApiProblemError } from '../services/api-client';
import type { FulfillmentDetails } from '../types';

export function CheckoutPage() {
  const {
    user,
    cart,
    navigate,
    navigateToCheckout,
    confirmOrder,
    checkoutBusy,
    degradedReadOnly,
    cents,
    preferences,
    t,
  } = useStore();
  const [phone, setPhone] = useState('');
  const [wilayaCode, setWilayaCode] = useState('');
  const [communeCode, setCommuneCode] = useState('');
  const [address, setAddress] = useState('');
  const [deliveryMethod, setDeliveryMethod] =
    useState<FulfillmentDetails['shipping_method']>('home_delivery');
  const [deliveryFeeQuote, setDeliveryFeeQuote] = useState<{
    wilayaCode: string;
    delivery_fee_cents: number;
    delivery_fee_note: string;
  } | null>(null);
  const [deliveryFeeLoading, setDeliveryFeeLoading] = useState(false);
  const [deliveryFeeError, setDeliveryFeeError] = useState('');
  const [quoteRetry, setQuoteRetry] = useState(0);

  useEffect(() => {
    if (!wilayaCode) {
      setDeliveryFeeQuote(null);
      setDeliveryFeeError('');
      setDeliveryFeeLoading(false);
      return;
    }

    let active = true;
    setDeliveryFeeLoading(true);
    setDeliveryFeeError('');
    void api
      .getDeliveryFeeQuote(wilayaCode)
      .then((quote) => {
        if (active) setDeliveryFeeQuote({ ...quote, wilayaCode });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDeliveryFeeQuote(null);
        setDeliveryFeeError(
          error instanceof ApiProblemError
            ? error.detail
            : 'delivery_fee_unavailable',
        );
      })
      .finally(() => {
        if (active) setDeliveryFeeLoading(false);
      });

    return () => {
      active = false;
    };
  }, [wilayaCode, quoteRetry]);

  if (!user) {
    return (
      <main className="page-shell">
        <div className="empty-state">
          <h1>{t('Sign in to complete your order')}</h1>
          <p>{t('Your bag will be ready when you return.')}</p>
          <button type="button" className="primary-button" onClick={navigateToCheckout}>
            {t('Continue to sign in')} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </main>
    );
  }

  if (cart.items.length === 0) {
    return (
      <main className="page-shell">
        <div className="empty-state">
          <h1>{t('Your bag is empty')}</h1>
          <button type="button" className="primary-button" onClick={() => navigate('shop')}>
            {t('Browse products')} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </main>
    );
  }

  const selectedWilaya = wilayas.find((wilaya) => wilaya.code === wilayaCode);
  const availableCommunes = communesByWilaya.get(wilayaCode) ?? [];
  const selectedCommune = availableCommunes.find((commune) => commune.code === communeCode);
  const activeDeliveryFee =
    deliveryFeeQuote?.wilayaCode === wilayaCode ? deliveryFeeQuote : null;
  const locationLanguage = preferences.language === 'ar' ? 'ar' : 'fr';
  const canSubmit =
    phone.trim().length >= 7 &&
    selectedWilaya !== undefined &&
    selectedCommune !== undefined &&
    address.trim().length >= 5 &&
    activeDeliveryFee !== null &&
    !deliveryFeeLoading &&
    !deliveryFeeError;

  const submitOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || !selectedWilaya || !selectedCommune || !activeDeliveryFee) return;
    await confirmOrder({
      phone: phone.trim(),
      wilaya: `${selectedWilaya.code} · ${locationLanguage === 'ar' ? selectedWilaya.name_ar : selectedWilaya.name}`,
      wilaya_code: selectedWilaya.code,
      commune: locationLanguage === 'ar' ? selectedCommune.name_ar : selectedCommune.name_fr,
      commune_code: selectedCommune.code,
      address: address.trim(),
      shipping_method: deliveryMethod,
      payment_method: 'cash_on_delivery',
      delivery_fee_cents: activeDeliveryFee.delivery_fee_cents,
      delivery_fee_note: activeDeliveryFee.delivery_fee_note,
    });
  };

  return (
    <main className="page-shell checkout-page">
      <div className="page-heading checkout-heading">
        <div>
          <div className="eyebrow">{t('SECURE CHECKOUT')}</div>
          <h1>{t('Delivery details')}</h1>
          <p>{t('We will confirm your delivery details before dispatch.')}</p>
        </div>
        <button type="button" className="text-button inline-flex items-center gap-1.5" onClick={() => navigate('cart')}>
          <ArrowLeft className="w-3.5 h-3.5" /> {t('Back to bag')}
        </button>
      </div>

      <form className="checkout-layout" onSubmit={(event) => void submitOrder(event)}>
        <div className="checkout-main">
          <section className="checkout-panel">
            <div className="checkout-panel-heading">
              <span className="checkout-step-number">01</span>
              <div><h2>{t('Contact details')}</h2><p>{t('The account details for this order')}</p></div>
            </div>
            <div className="checkout-account-card">
              <span className="checkout-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span><strong>{user.name}</strong><small>{user.email}</small></span>
              <button type="button" className="text-button" onClick={() => navigate('account')}>{t('Edit profile')}</button>
            </div>
            <label className="checkout-field">
              <span>{t('Phone number')}</span>
              <input
                type="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="+213"
                required
                minLength={7}
                maxLength={32}
              />
              <small>{t('Used by the delivery service to arrange your order.')}</small>
            </label>
          </section>

          <section className="checkout-panel">
            <div className="checkout-panel-heading">
              <span className="checkout-step-number">02</span>
              <div><h2>{t('Delivery address')}</h2><p>{t('Algeria · 69 wilayas')}</p></div>
            </div>
            <label className="checkout-field">
              <span>{t('Wilaya')}</span>
              <select
                value={wilayaCode}
                onChange={(event) => {
                  setWilayaCode(event.target.value);
                  setCommuneCode('');
                }}
                required
              >
                <option value="">{t('Select your wilaya')}</option>
                {wilayas.map((wilaya) => (
                  <option value={wilaya.code} key={wilaya.code}>
                    {wilaya.code} · {locationLanguage === 'ar' ? wilaya.name_ar : wilaya.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="checkout-field">
              <span>{t('Commune')}</span>
              <select
                value={communeCode}
                onChange={(event) => setCommuneCode(event.target.value)}
                autoComplete="address-level2"
                disabled={!wilayaCode}
                required
              >
                <option value="">
                  {wilayaCode ? t('Select your commune') : t('Select your wilaya first')}
                </option>
                {availableCommunes.map((commune) => (
                  <option value={commune.code} key={commune.code}>
                    {locationLanguage === 'ar' ? commune.name_ar : commune.name_fr}
                  </option>
                ))}
              </select>
            </label>
            <label className="checkout-field">
              <span>{t('Street address and delivery notes')}</span>
              <textarea
                autoComplete="street-address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder={t('Building, street, floor, nearby landmark')}
                required
                minLength={5}
                maxLength={240}
                rows={3}
              />
            </label>
            <div className="delivery-option-card">
              <span className="delivery-option-icon"><Truck className="w-4 h-4" /></span>
              <span><strong>{t('Home delivery')}</strong><small>{t('Fee estimate depends on your selected wilaya.')}</small></span>
              <input type="radio" name="delivery-method" checked={deliveryMethod === 'home_delivery'} onChange={() => setDeliveryMethod('home_delivery')} aria-label={t('Home delivery')} />
            </div>
            <div className="delivery-option-card">
              <span className="delivery-option-icon"><MapPin className="w-4 h-4" /></span>
              <span><strong>{t('Courier agency pickup')}</strong><small>{t('Enter your preferred agency in the address notes.')}</small></span>
              <input type="radio" name="delivery-method" checked={deliveryMethod === 'desk_delivery'} onChange={() => setDeliveryMethod('desk_delivery')} aria-label={t('Courier agency pickup')} />
            </div>
            <p className="delivery-fee-note"><MapPin className="w-3.5 h-3.5" />{t('Delivery estimates are based on distance from Algiers and may be confirmed by the courier before dispatch.')}</p>
          </section>

          <section className="checkout-panel">
            <div className="checkout-panel-heading">
              <span className="checkout-step-number">03</span>
              <div><h2>{t('Payment')}</h2><p>{t('Choose how you will pay for this order')}</p></div>
            </div>
            <label className="payment-option-card">
              <input type="radio" name="payment-method" checked readOnly />
              <span className="cash-icon">DA</span>
              <span><strong>{t('Cash on delivery')}</strong><small>{t('Pay the items subtotal and estimated delivery fee to the courier.')}</small></span>
              <span className="payment-selected">{t('Selected')}</span>
            </label>
          </section>
        </div>

        <aside className="checkout-review">
          <div className="eyebrow">{t('FINAL REVIEW')}</div>
          <h2>{t('Your order')}</h2>
          <div className="checkout-review-items">
            {cart.items.map((item) => (
              <div className="checkout-review-item" key={item.product_id}>
                <span className="checkout-review-thumb">
                  {item.product.image ? <img src={item.product.image} alt="" /> : item.product.icon}
                  <i>{item.quantity}</i>
                </span>
                <span><strong>{item.product.name}</strong><small>{item.product.category}</small></span>
                <b>{cents(item.line_total_cents)}</b>
              </div>
            ))}
          </div>
          <div className="checkout-total-lines">
            <div><span>{t('Items subtotal')}</span><b>{cents(cart.total_cents)}</b></div>
            <div>
              <span>{t('Estimated delivery fee')}</span>
              <b>
                {deliveryFeeLoading
                  ? t('Calculating...')
                  : activeDeliveryFee
                    ? cents(activeDeliveryFee.delivery_fee_cents)
                    : t('Select your wilaya to see the estimate')}
              </b>
            </div>
            {deliveryFeeError && (
              <p className="checkout-error" role="alert">
                {deliveryFeeError === 'delivery_fee_unavailable'
                  ? t('Could not calculate the delivery estimate. Please retry.')
                  : deliveryFeeError}{' '}
                <button type="button" className="text-button" onClick={() => setQuoteRetry((value) => value + 1)}>
                  {t('Retry')}
                </button>
              </p>
            )}
            <div className="checkout-total">
              <span>{t('Estimated total due at delivery')}</span>
              <strong>
                {activeDeliveryFee
                  ? cents(cart.total_cents + activeDeliveryFee.delivery_fee_cents)
                  : '—'}
              </strong>
            </div>
          </div>
          {degradedReadOnly && <p className="checkout-error">{t('Orders are temporarily unavailable while the store is in read-only mode.')}</p>}
          <button type="submit" className="primary-button full-width checkout-submit" disabled={!canSubmit || checkoutBusy || degradedReadOnly}>
            {checkoutBusy ? t('Placing your order…') : t('Place order')}
            {!checkoutBusy && <ArrowRight className="w-4 h-4" />}
          </button>
          <p className="checkout-terms"><ShieldCheck className="w-3.5 h-3.5" />{t('Your order will be reserved after you place it. The store will contact you to confirm delivery.')}</p>
        </aside>
      </form>
    </main>
  );
}
