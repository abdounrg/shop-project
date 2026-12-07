import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { dbTopology } from '../db.js';
import { ProblemError } from '../problem.js';

const SUPPORT_CATEGORIES = ['order_delivery', 'product_question', 'payment', 'account_help', 'other'] as const;
type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

function isSupportCategory(value: string): value is SupportCategory {
  return (SUPPORT_CATEGORIES as readonly string[]).includes(value);
}

interface TicketRow {
  id: string;
  category: SupportCategory;
  order_number: string | null;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  admin_reply: string;
  created_at: string;
  updated_at: string;
}

function serializeTicket(row: TicketRow) {
  const id = Number(row.id);
  return {
    id,
    ticket_number: `PJ-${String(id).padStart(6, '0')}`,
    category: row.category,
    order_number: row.order_number ?? undefined,
    subject: row.subject,
    message: row.message,
    status: row.status,
    admin_reply: row.admin_reply,
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

export const supportRouter = Router();
supportRouter.use(requireAuth);

supportRouter.get('/', async (req, res, next) => {
  try {
    const tickets = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const result = await client.query<TicketRow>(
          `SELECT t.id::text, t.category, o.order_number, t.subject, t.message, t.status,
                  t.admin_reply, t.created_at::text, t.updated_at::text
           FROM support_tickets t
           LEFT JOIN orders o ON o.id = t.order_id
           WHERE t.user_id = $1
           ORDER BY t.created_at DESC, t.id DESC`,
          [Number(req.user!.sub)],
        );
        return result.rows.map(serializeTicket);
      },
    );
    res.json({ tickets, count: tickets.length });
  } catch (err) {
    next(err);
  }
});

supportRouter.post('/', async (req, res, next) => {
  try {
    const subject = String(req.body?.subject ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const category = String(req.body?.category ?? '').trim();
    const orderNumber = String(req.body?.order_number ?? '').trim();
    if (!isSupportCategory(category)) {
      throw new ProblemError(400, 'urn:shop:invalid-support-category', 'Invalid Support Category', 'Choose a valid support issue type.');
    }
    if (subject.length < 4 || subject.length > 120 || message.length < 10 || message.length > 3000) {
      throw new ProblemError(400, 'urn:shop:invalid-support-request', 'Invalid Support Request', 'Add a subject (4–120 characters) and a message (10–3000 characters).');
    }

    const ticket = await dbTopology.withWriteClient(res, async (client) => {
      let orderId: number | null = null;
      if (orderNumber) {
        const order = await client.query<{ id: string }>(
          'SELECT id::text FROM orders WHERE order_number = $1 AND user_id = $2',
          [orderNumber, Number(req.user!.sub)],
        );
        if (!order.rows[0]) {
          throw new ProblemError(404, 'urn:shop:order-not-found', 'Order Not Found', 'That order could not be found in your account.');
        }
        orderId = Number(order.rows[0].id);
      }

      const inserted = await client.query<TicketRow>(
        `INSERT INTO support_tickets (user_id, order_id, category, subject, message)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id::text, category, NULL::text AS order_number, subject, message, status,
                   admin_reply, created_at::text, updated_at::text`,
        [Number(req.user!.sub), orderId, category, subject, message],
      );
      const saved = serializeTicket(inserted.rows[0]);
      const linked = orderNumber ? { ...saved, order_number: orderNumber } : saved;
      const lsn = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
      return { result: linked, writeLsn: lsn.rows[0]?.lsn };
    });

    res.status(201).json({ ticket });
  } catch (err) {
    next(err);
  }
});
