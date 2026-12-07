import { useEffect, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api, ApiProblemError } from '../services/api-client';
import { SUPPORT_CATEGORY_LABELS, type SupportTicket } from '../types';

export function AdminSupportInbox() {
  const { date, pushToast, t } = useStore();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statuses, setStatuses] = useState<Record<number, SupportTicket['status']>>({});
  const [replies, setReplies] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);

  const load = async () => {
    try {
      setTickets(await api.getAdminSupportTickets());
    } catch (error) {
      pushToast(error instanceof ApiProblemError ? error.detail : t('Could not load support requests.'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const save = async (ticket: SupportTicket) => {
    setSavingId(ticket.id);
    try {
      const updated = await api.updateAdminSupportTicket(ticket.id, {
        status: statuses[ticket.id] ?? ticket.status,
        admin_reply: replies[ticket.id] ?? ticket.admin_reply,
      });
      setTickets((current) => current.map((item) => item.id === updated.id ? updated : item));
      pushToast(t('Your reply and status have been saved.'), 'success');
    } catch (error) {
      pushToast(error instanceof ApiProblemError ? error.detail : t('Could not update this support request.'), 'error');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="admin-support-inbox">
      <div className="admin-panel-heading">
        <div><span className="eyebrow">CUSTOMER CARE</span><h2>{t('Support inbox')}</h2></div>
        <span className="admin-select-tag">{tickets.filter((ticket) => ticket.status !== 'resolved').length} {t('OPEN')}</span>
      </div>
      {loading ? <div className="admin-empty">{t('Loading support requests...')}</div> : tickets.length ? tickets.map((ticket) => (
        <article className="admin-support-ticket" key={ticket.id}>
          <div className="admin-support-ticket-heading">
            <div><span className="eyebrow">{ticket.ticket_number}{ticket.order_number ? ` · ${ticket.order_number}` : ''}</span><span className="support-category-badge">{t(SUPPORT_CATEGORY_LABELS[ticket.category])}</span><h3>{ticket.subject}</h3></div>
            <div><strong>{ticket.customer_name}</strong><small>{ticket.email}</small><time>{date(ticket.created_at)}</time></div>
          </div>
          <p className="admin-support-message">{ticket.message}</p>
          <div className="admin-support-actions">
            <label>{t('Status')}<select value={statuses[ticket.id] ?? ticket.status} onChange={(event) => setStatuses((current) => ({ ...current, [ticket.id]: event.target.value as SupportTicket['status'] }))}>
              <option value="open">{t('open')}</option><option value="in_progress">{t('in_progress')}</option><option value="resolved">{t('resolved')}</option>
            </select></label>
            <label className="admin-support-reply">{t('Store reply')}<textarea rows={3} maxLength={3000} value={replies[ticket.id] ?? ticket.admin_reply} onChange={(event) => setReplies((current) => ({ ...current, [ticket.id]: event.target.value }))} placeholder={t('Write a reply for the customer')} /></label>
            <button type="button" className="primary-button" onClick={() => void save(ticket)} disabled={savingId === ticket.id}><Send className="w-3.5 h-3.5" /> {savingId === ticket.id ? t('Saving...') : t('Save reply')}</button>
          </div>
        </article>
      )) : <div className="admin-empty"><MessageSquare /><b>{t('No support requests yet')}</b><small>{t('Customer messages will appear here.')}</small></div>}
    </section>
  );
}
