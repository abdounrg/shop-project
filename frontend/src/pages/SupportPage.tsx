import { useEffect, useState } from 'react';
import { ArrowLeft, Headset, MessageCircle, Send } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api, ApiProblemError } from '../services/api-client';
import { SUPPORT_CATEGORY_LABELS, type SupportCategory, type SupportTicket } from '../types';

export function SupportPage() {
  const { user, orders, refreshOrders, navigate, date, pushToast, t } = useStore();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<SupportCategory | ''>('');
  const [orderNumber, setOrderNumber] = useState(() => sessionStorage.getItem('pixel-jinx:support-order') ?? '');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    void Promise.all([api.getSupportTickets(), refreshOrders()]).then(([nextTickets]) => {
      if (active) setTickets(nextTickets);
    }).catch(() => {
      if (active) pushToast(t('Could not load your support requests.'), 'error');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user, refreshOrders, pushToast, t]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) {
      navigate('account');
      return;
    }
    if (!category) {
      pushToast(t('Choose an issue type'), 'error');
      return;
    }
    setSending(true);
    try {
      const ticket = await api.createSupportTicket({
        category,
        subject: subject.trim(),
        message: message.trim(),
        ...(orderNumber ? { order_number: orderNumber } : {}),
      });
      setTickets((current) => [ticket, ...current]);
      setSubject('');
      setMessage('');
      setCategory('');
      setOrderNumber('');
      sessionStorage.removeItem('pixel-jinx:support-order');
      pushToast(t('Your support request has been sent.'), 'success');
    } catch (error) {
      pushToast(error instanceof ApiProblemError ? error.detail : t('Could not send your request. Please try again.'), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="page-shell support-shell">
      <button type="button" className="back-link inline-flex items-center gap-1.5" onClick={() => navigate(user ? 'orders' : 'shop')}>
        <ArrowLeft className="w-3.5 h-3.5" /> {t('Back')}
      </button>
      <div className="support-heading">
        <span className="support-icon"><Headset /></span>
        <div><span className="eyebrow">PIXEL JINX / CUSTOMER CARE</span><h1>{t('How can we help?')}</h1><p>{t('Send us a message about an order or product. Your request and any reply will stay here.')}</p></div>
      </div>

      {user ? (
        <div className="support-layout">
          <form className="support-form" onSubmit={submit}>
            <h2>{t('Contact support')}</h2>
            <label>{t('Subject')}<input value={subject} onChange={(event) => setSubject(event.target.value)} minLength={4} maxLength={120} required placeholder={t('What do you need help with?')} /></label>
            <label>{t('Issue type')}
              <select value={category} onChange={(event) => {
                const value = event.target.value;
                if (value === 'order_delivery' || value === 'product_question' || value === 'payment' || value === 'account_help' || value === 'other') {
                  setCategory(value);
                } else {
                  setCategory('');
                }
              }} required>
                <option value="">{t('Choose an issue type')}</option>
                <option value="order_delivery">{t(SUPPORT_CATEGORY_LABELS.order_delivery)}</option>
                <option value="product_question">{t(SUPPORT_CATEGORY_LABELS.product_question)}</option>
                <option value="payment">{t(SUPPORT_CATEGORY_LABELS.payment)}</option>
                <option value="account_help">{t(SUPPORT_CATEGORY_LABELS.account_help)}</option>
                <option value="other">{t(SUPPORT_CATEGORY_LABELS.other)}</option>
              </select>
            </label>
            <label>{t('Related order (optional)')}
              <select value={orderNumber} onChange={(event) => setOrderNumber(event.target.value)}>
                <option value="">{t('No related order')}</option>
                {orders.map((order) => <option key={order.id} value={order.order_number}>{order.order_number} · {date(order.createdAt)}</option>)}
              </select>
            </label>
            <label>{t('Message')}<textarea value={message} onChange={(event) => setMessage(event.target.value)} minLength={10} maxLength={3000} rows={7} required placeholder={t('Tell us what happened and how we can help.')} /></label>
            <small>{message.length}/3000</small>
            <button type="submit" className="primary-button" disabled={sending}><Send className="w-3.5 h-3.5" /> {sending ? t('Sending...') : t('Send request')}</button>
          </form>

          <section className="support-ticket-list">
            <div className="support-ticket-heading"><div><span className="eyebrow">{t('YOUR MESSAGES')}</span><h2>{t('Support requests')}</h2></div><MessageCircle /></div>
            {loading ? <p className="support-empty">{t('Loading your requests...')}</p> : tickets.length ? tickets.map((ticket) => (
              <article className="support-ticket" key={ticket.id}>
                <div className="support-ticket-meta"><strong>{ticket.ticket_number}</strong><span className="support-category-badge">{t(SUPPORT_CATEGORY_LABELS[ticket.category])}</span><span className={`support-status ${ticket.status}`}>{t(ticket.status)}</span><time>{date(ticket.created_at)}</time></div>
                <h3>{ticket.subject}</h3>
                {ticket.order_number && <small>{t('Order')}: {ticket.order_number}</small>}
                <p>{ticket.message}</p>
                {ticket.admin_reply && <div className="support-reply"><b>{t('Store reply')}</b><p>{ticket.admin_reply}</p></div>}
              </article>
            )) : <div className="support-empty"><MessageCircle /><b>{t('No support requests yet')}</b><span>{t('When you contact us, your messages and replies will appear here.')}</span></div>}
          </section>
        </div>
      ) : (
        <div className="support-sign-in"><p>{t('Sign in to create a support request and see replies.')}</p><button type="button" className="primary-button" onClick={() => navigate('account')}>{t('Sign in')}</button></div>
      )}
    </main>
  );
}
