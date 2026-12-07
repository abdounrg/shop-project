import crypto from 'node:crypto';
import { Router } from 'express';
import { requireAdmin } from '../auth.js';
import { dbTopology } from '../db.js';
import { ProblemError } from '../problem.js';
import {
  resolveProductId,
  serializeProduct,
  type DbProductRow,
} from './catalog.js';
import {
  serializeOrder,
  type DbOrderHeaderRow,
  type DbOrderItemRow,
} from './orders.js';
import {
  serializeStory,
  type StorefrontNewsRow,
} from './storefront-news.js';

const CATEGORY_THEMES: Record<string, string> = {
  Games: 'game-elden',
  'Gift Cards': 'gift-steam',
  Audio: 'pink',
  Accessories: 'orange',
  'PC & Computing': 'indigo',
  Wearables: 'blue',
  Cameras: 'coral',
};

function makeSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product'
  );
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function normalizeProductImages(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ProblemError(400, 'urn:shop:invalid-product-images', 'Invalid Product Images', 'Product images must be a list.');
  }
  const images = value.map((item) => String(item ?? '').trim()).filter(Boolean);
  const totalLength = images.reduce((total, image) => total + image.length, 0);
  if (images.length > 5 || totalLength > 3_300_000 || images.some((image) => !/^(https?:\/\/|\/|\.\/|data:image\/)/i.test(image)) || images.some((image) => image.length > 900_000)) {
    throw new ProblemError(400, 'urn:shop:invalid-product-images', 'Invalid Product Images', 'Add up to five valid product images. Uploaded images must be compressed first.');
  }
  return images;
}

function normalizeProductDetails(value: unknown): Record<string, string> {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    edition: String(raw.edition ?? '').trim().slice(0, 120),
    region: String(raw.region ?? '').trim().slice(0, 120),
    condition: String(raw.condition ?? '').trim().slice(0, 80),
    warranty: String(raw.warranty ?? '').trim().slice(0, 160),
    returns: String(raw.returns ?? '').trim().slice(0, 160),
  };
}

export const adminRouter = Router();

adminRouter.use(requireAdmin);

function normalizeStorefrontStory(value: unknown) {
  const body = value && typeof value === 'object'
    ? value as Record<string, unknown>
    : {};
  const title = String(body.title ?? '').trim();
  const subtitle = String(body.subtitle ?? '').trim();
  const image = String(body.image ?? '').trim();
  const productId = body.productId === undefined || body.productId === null || body.productId === ''
    ? null
    : Number(body.productId);
  if (
    !title ||
    title.length > 100 ||
    subtitle.length > 160 ||
    image.length > 900_000 ||
    !/^(https?:\/\/|\/|data:image\/)/i.test(image) ||
    (productId !== null && (!Number.isSafeInteger(productId) || productId <= 0))
  ) {
    throw new ProblemError(
      400,
      'urn:shop:invalid-storefront-story',
      'Invalid Storefront Story',
      'Provide a headline, a valid image, and a valid optional product link.',
    );
  }
  return { title, subtitle, image, productId };
}

adminRouter.get('/news', async (req, res, next) => {
  try {
    const stories = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const result = await client.query<StorefrontNewsRow>(
          `SELECT id::text, title, subtitle, image_url, product_id::text
           FROM storefront_news
           ORDER BY sort_order ASC, id ASC`,
        );
        return result.rows.map(serializeStory);
      },
    );
    res.json({ stories, count: stories.length });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/news/import-local', async (req, res, next) => {
  try {
    const rawStories: unknown = req.body?.stories;
    if (!Array.isArray(rawStories)) {
      throw new ProblemError(400, 'urn:shop:invalid-storefront-stories', 'Invalid Stories', 'Provide the saved storefront stories to import.');
    }
    const stories = rawStories.map(normalizeStorefrontStory);
    const imported = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        await client.query('LOCK TABLE storefront_news IN EXCLUSIVE MODE');
        const existing = await client.query<StorefrontNewsRow>(
          `SELECT id::text, title, subtitle, image_url, product_id::text
           FROM storefront_news
           ORDER BY sort_order ASC, id ASC`,
        );
        if (existing.rows.length > 0 || stories.length === 0) {
          const lsn = await client.query<{ lsn: string }>(
            'SELECT pg_current_wal_lsn()::text AS lsn',
          );
          await client.query('COMMIT');
          return {
            result: existing.rows.map(serializeStory),
            writeLsn: lsn.rows[0]?.lsn,
          };
        }

        const inserted: ReturnType<typeof serializeStory>[] = [];
        for (const [index, story] of stories.entries()) {
          const result = await client.query<StorefrontNewsRow>(
            `INSERT INTO storefront_news (title, subtitle, image_url, product_id, sort_order)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id::text, title, subtitle, image_url, product_id::text`,
            [story.title, story.subtitle, story.image, story.productId, index],
          );
          inserted.push(serializeStory(result.rows[0]));
        }
        const lsn = await client.query<{ lsn: string }>(
          'SELECT pg_current_wal_lsn()::text AS lsn',
        );
        await client.query('COMMIT');
        return { result: inserted, writeLsn: lsn.rows[0]?.lsn };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
    res.json({ stories: imported });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/news', async (req, res, next) => {
  try {
    const story = normalizeStorefrontStory(req.body);
    const created = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        await client.query(
          'UPDATE storefront_news SET sort_order = sort_order + 1, updated_at = now()',
        );
        const result = await client.query<StorefrontNewsRow>(
          `INSERT INTO storefront_news (title, subtitle, image_url, product_id, sort_order)
           VALUES ($1, $2, $3, $4, 0)
           RETURNING id::text, title, subtitle, image_url, product_id::text`,
          [story.title, story.subtitle, story.image, story.productId],
        );
        const lsn = await client.query<{ lsn: string }>(
          'SELECT pg_current_wal_lsn()::text AS lsn',
        );
        await client.query('COMMIT');
        return { result: serializeStory(result.rows[0]), writeLsn: lsn.rows[0]?.lsn };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
    res.status(201).json({ story: created });
  } catch (error) {
    next(error);
  }
});

adminRouter.put('/news/order', async (req, res, next) => {
  try {
    const rawIds: unknown = req.body?.ids;
    if (!Array.isArray(rawIds)) {
      throw new ProblemError(400, 'urn:shop:invalid-news-order', 'Invalid Story Order', 'Provide the ordered list of story IDs.');
    }
    const ids = rawIds.map(Number);
    if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
      throw new ProblemError(400, 'urn:shop:invalid-news-order', 'Invalid Story Order', 'Story IDs must be unique positive integers.');
    }

    const reordered = await dbTopology.withWriteClient(res, async (client) => {
      const current = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM storefront_news',
      );
      if (Number(current.rows[0]?.count) !== ids.length) {
        throw new ProblemError(409, 'urn:shop:news-changed', 'Stories Changed', 'Refresh the story list before changing its order.');
      }
      await client.query(
        `WITH requested_order AS (
           SELECT id, ordinality - 1 AS position
           FROM unnest($1::bigint[]) WITH ORDINALITY AS requested(id, ordinality)
         )
         UPDATE storefront_news AS story
         SET sort_order = requested_order.position, updated_at = now()
         FROM requested_order
         WHERE story.id = requested_order.id`,
        [ids],
      );
      const lsn = await client.query<{ lsn: string }>(
         'SELECT pg_current_wal_lsn()::text AS lsn',
      );
      return { result: true, writeLsn: lsn.rows[0]?.lsn };
    });
    res.json({ success: reordered });
  } catch (error) {
    next(error);
  }
});

adminRouter.put('/news/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ProblemError(400, 'urn:shop:invalid-storefront-story', 'Invalid Story ID', 'Provide a valid story ID.');
    }
    const story = normalizeStorefrontStory(req.body);
    const updated = await dbTopology.withWriteClient(res, async (client) => {
      const result = await client.query<StorefrontNewsRow>(
        `UPDATE storefront_news
         SET title = $1, subtitle = $2, image_url = $3, product_id = $4, updated_at = now()
         WHERE id = $5
         RETURNING id::text, title, subtitle, image_url, product_id::text`,
        [story.title, story.subtitle, story.image, story.productId, id],
      );
      if (!result.rows[0]) {
        throw new ProblemError(404, 'urn:shop:story-not-found', 'Story Not Found', 'No storefront story matches this ID.');
      }
      const lsn = await client.query<{ lsn: string }>(
        'SELECT pg_current_wal_lsn()::text AS lsn',
      );
      return { result: serializeStory(result.rows[0]), writeLsn: lsn.rows[0]?.lsn };
    });
    res.json({ story: updated });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete('/news/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ProblemError(400, 'urn:shop:invalid-storefront-story', 'Invalid Story ID', 'Provide a valid story ID.');
    }
    const deleted = await dbTopology.withWriteClient(res, async (client) => {
      const result = await client.query(
        'DELETE FROM storefront_news WHERE id = $1',
        [id],
      );
      if (result.rowCount === 0) {
        throw new ProblemError(404, 'urn:shop:story-not-found', 'Story Not Found', 'No storefront story matches this ID.');
      }
      const lsn = await client.query<{ lsn: string }>(
        'SELECT pg_current_wal_lsn()::text AS lsn',
      );
      return { result: true, writeLsn: lsn.rows[0]?.lsn };
    });
    res.json({ success: deleted });
  } catch (error) {
    next(error);
  }
});

const ORDER_STATUS_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refunded'],
  delivered: ['refunded'],
  cancelled: [],
  refunded: [],
};

// 1. All placed orders across all customers (with node & WAL provenance)
adminRouter.get('/orders', async (req, res, next) => {
  try {
    const requestedLimit = Number(req.query.limit ?? 500);
    const beforeCreatedAt =
      typeof req.query.before_created_at === 'string'
        ? req.query.before_created_at
        : null;
    const beforeId =
      typeof req.query.before_id === 'string'
        ? Number(req.query.before_id)
        : null;
    if (
      !Number.isSafeInteger(requestedLimit) ||
      requestedLimit < 1 ||
      (beforeCreatedAt === null) !== (beforeId === null) ||
      (beforeCreatedAt !== null && !Number.isFinite(Date.parse(beforeCreatedAt))) ||
      (beforeId !== null && (!Number.isSafeInteger(beforeId) || beforeId < 1))
    ) {
      throw new ProblemError(
        400,
        'urn:shop:invalid-pagination',
        'Invalid Order Pagination',
        'limit must be a positive integer; the optional order cursor must contain a valid timestamp and positive ID.',
      );
    }
    const limit = Math.min(requestedLimit, 500);
    const orders = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const heads = await client.query<DbOrderHeaderRow>(
          `SELECT
             o.id, o.order_number, o.user_id,
             u.display_name AS customer_name, u.email AS customer_email,
             o.idempotency_key::text, o.request_hash, o.status, o.total_cents,
             o.fulfillment_json, o.status_history_json,
             o.served_by, host(o.accepted_by_db) AS accepted_by_db,
             o.commit_lsn, o.created_at::text
           FROM orders o
           JOIN users u ON u.id = o.user_id
           WHERE o.status <> 'processing'
             AND ($1::timestamptz IS NULL OR (o.created_at, o.id) < ($1::timestamptz, $2::bigint))
           ORDER BY o.created_at DESC, o.id DESC
           LIMIT $3`,
          [beforeCreatedAt, beforeId, limit],
        );
        if (!heads.rows.length) return [];
        const ids = heads.rows.map((h) => Number(h.id));
        const itemsRes = await client.query<DbOrderItemRow>(
          `SELECT order_id, product_id, product_sku, product_name, product_icon, quantity, unit_price_cents
           FROM order_items
           WHERE order_id = ANY($1::bigint[])
           ORDER BY product_id ASC`,
          [ids],
        );
        const byOrder = new Map<string, DbOrderItemRow[]>();
        for (const r of itemsRes.rows) {
          const list = byOrder.get(String(r.order_id)) ?? [];
          list.push(r);
          byOrder.set(String(r.order_id), list);
        }
        return heads.rows.map((h) =>
          serializeOrder(h, byOrder.get(String(h.id)) ?? []),
        );
      },
    );
    res.json({ orders, count: orders.length });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const nextStatus = String(req.body?.status ?? '').toLowerCase();
    if (!Number.isInteger(orderId) || orderId <= 0 || !ORDER_STATUS_TRANSITIONS[nextStatus]) {
      throw new ProblemError(400, 'urn:shop:invalid-order-status', 'Invalid Order Status', 'Provide a valid order id and lifecycle status.');
    }

    const result = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      let inTx = true;
      try {
        await client.query("SET LOCAL lock_timeout = '3s'");
        const locked = await client.query<{ status: string }>(
          'SELECT status FROM orders WHERE id = $1 FOR UPDATE',
          [orderId],
        );
        const currentStatus = locked.rows[0]?.status;
        if (!currentStatus) {
          throw new ProblemError(404, 'urn:shop:order-not-found', 'Order Not Found', 'No order matches this id.');
        }
        if (currentStatus === nextStatus) {
          await client.query('COMMIT');
          inTx = false;
          return { result: { status: nextStatus } };
        }
        if (!ORDER_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
          throw new ProblemError(
            409,
            'urn:shop:invalid-order-transition',
            'Status Change Not Allowed',
            'An order cannot move from ' + currentStatus + ' to ' + nextStatus + '.',
          );
        }

        if (nextStatus === 'cancelled') {
          const lines = await client.query<{ product_id: string; quantity: number; stock: number }>(
            'SELECT p.id AS product_id, oi.quantity, p.stock FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1 ORDER BY p.id ASC FOR UPDATE OF p',
            [orderId],
          );
          for (const line of lines.rows) {
            const productId = Number(line.product_id);
            const nextStock = Number(line.stock) + Number(line.quantity);
            await client.query('UPDATE products SET stock = $1, updated_at = now() WHERE id = $2', [nextStock, productId]);
            await client.query("SELECT record_stock_movement($1, $2, $3, 'cancel', $4)", [productId, Number(line.quantity), nextStock, orderId]);
          }
        }

        const message = String(req.body?.message ?? '').trim().slice(0, 200) || 'Order updated to ' + nextStatus;
        await client.query(
          "UPDATE orders SET status = $1::text, updated_at = now(), status_history_json = status_history_json || jsonb_build_array(jsonb_build_object('status', $1::text, 'message', $2::text, 'created_at', now(), 'changed_by', $3::bigint)) WHERE id = $4::bigint",
          [nextStatus, message, Number(req.user!.sub), orderId],
        );
        await client.query('COMMIT');
        inTx = false;
        return { result: { status: nextStatus } };
      } catch (error) {
        if (inTx) await client.query('ROLLBACK');
        throw error;
      }
    });

    res.json({ order_id: orderId, status: result.status });
  } catch (err) {
    next(err);
  }
});

// 2. Customer directory aggregated from database users & orders
adminRouter.get('/customers', async (req, res, next) => {
  try {
    const customers = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const q = await client.query<{
          id: string;
          username: string;
          email: string;
          display_name: string;
          created_at: string;
          order_count: string;
          total_spent_cents: string;
          latest_order_at: string | null;
        }>(
          `SELECT
             u.id, u.username, u.email, u.display_name, u.created_at::text,
             (COUNT(o.id) FILTER (WHERE o.status <> 'processing'))::text AS order_count,
             (COALESCE(SUM(o.total_cents) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded')), 0))::text AS total_spent_cents,
             (MAX(o.created_at) FILTER (WHERE o.status <> 'processing'))::text AS latest_order_at
           FROM users u
           LEFT JOIN orders o ON o.user_id = u.id
           WHERE u.role = 'customer'
           GROUP BY u.id
           HAVING (COUNT(o.id) FILTER (WHERE o.status <> 'processing')) > 0 OR u.username = 'player'
           ORDER BY COALESCE(SUM(o.total_cents) FILTER (WHERE o.status NOT IN ('cancelled', 'refunded')), 0) DESC, u.id ASC`,
        );
        return q.rows.map((r) => ({
          id: Number(r.id),
          username: r.username,
          name: r.display_name,
          email: r.email,
          order_count: Number(r.order_count),
          total_spent_cents: Number(r.total_spent_cents),
          total_spent_dzd: Math.round(Number(r.total_spent_cents) / 100),
          latest_order_at: r.latest_order_at
            ? new Date(r.latest_order_at).toISOString()
            : null,
          created_at: new Date(r.created_at).toISOString(),
        }));
      },
    );
    res.json({ customers, count: customers.length });
  } catch (err) {
    next(err);
  }
});

// Customer care inbox
adminRouter.get('/support', async (req, res, next) => {
  try {
    const tickets = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const result = await client.query(
          `SELECT t.id::text, t.user_id::text, u.display_name AS customer_name,
                  u.email, o.order_number, t.category, t.subject, t.message, t.status,
                  t.admin_reply, t.created_at::text, t.updated_at::text
           FROM support_tickets t
           JOIN users u ON u.id = t.user_id
           LEFT JOIN orders o ON o.id = t.order_id
           ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                    t.created_at ASC`,
        );
        return result.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          user_id: Number(row.user_id),
          ticket_number: `PJ-${String(row.id).padStart(6, '0')}`,
          created_at: new Date(String(row.created_at)).toISOString(),
          updated_at: new Date(String(row.updated_at)).toISOString(),
        }));
      },
    );
    res.json({ tickets, count: tickets.length });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/support/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body?.status ?? '').trim();
    const reply = req.body?.admin_reply === undefined ? undefined : String(req.body.admin_reply).trim();
    if (!Number.isInteger(id) || id <= 0 || !['open', 'in_progress', 'resolved'].includes(status)) {
      throw new ProblemError(400, 'urn:shop:invalid-support-update', 'Invalid Support Update', 'Choose a valid support status.');
    }
    if (reply !== undefined && reply.length > 3000) {
      throw new ProblemError(400, 'urn:shop:invalid-support-reply', 'Support Reply Too Long', 'Keep the support reply under 3000 characters.');
    }

    const ticket = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const updated = await client.query(
          `UPDATE support_tickets
           SET status = $1, admin_reply = COALESCE($2, admin_reply), updated_at = now()
           WHERE id = $3
           RETURNING id`,
          [status, reply ?? null, id],
        );
        if (!updated.rowCount) {
          throw new ProblemError(404, 'urn:shop:support-ticket-not-found', 'Support Request Not Found', 'That support request no longer exists.');
        }
        const row = await client.query(
          `SELECT t.id::text, t.user_id::text, u.display_name AS customer_name,
                  u.email, o.order_number, t.category, t.subject, t.message, t.status,
                  t.admin_reply, t.created_at::text, t.updated_at::text
           FROM support_tickets t
           JOIN users u ON u.id = t.user_id
           LEFT JOIN orders o ON o.id = t.order_id
           WHERE t.id = $1`,
          [id],
        );
        const lsn = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return {
          result: {
            ...row.rows[0],
            id: Number(row.rows[0].id),
            user_id: Number(row.rows[0].user_id),
            ticket_number: `PJ-${String(row.rows[0].id).padStart(6, '0')}`,
            created_at: new Date(String(row.rows[0].created_at)).toISOString(),
            updated_at: new Date(String(row.rows[0].updated_at)).toISOString(),
          },
          writeLsn: lsn.rows[0]?.lsn,
        };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
    res.json({ ticket });
  } catch (err) {
    next(err);
  }
});

// 3. Create catalog product + genesis ledger entry
adminRouter.post('/products', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    const category = String(req.body?.category ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    const platform = req.body?.platform ? String(req.body.platform).trim() : null;
    const priceCents =
      req.body?.price_cents !== undefined
        ? Math.round(Number(req.body.price_cents))
        : Math.round(Number(req.body?.price ?? 0) * 100);
    const prevPriceCents =
      req.body?.previous_price_cents !== undefined
        ? req.body.previous_price_cents === null
          ? null
          : Math.round(Number(req.body.previous_price_cents))
        : req.body?.previousPrice
          ? Math.round(Number(req.body.previousPrice) * 100)
          : null;
    const stock = Math.round(Number(req.body?.stock ?? 0));
    const rating = Math.min(5, Math.max(0, Number(req.body?.rating ?? 4.8)));
    const tag = String(req.body?.tag ?? 'NEW').trim() || 'NEW';
    const icon = String(req.body?.icon ?? '✦').trim() || '✦';
    const theme =
      String(req.body?.theme ?? '').trim() ||
      CATEGORY_THEMES[category] ||
      'violet';
    const providedImages = req.body?.images !== undefined
      ? req.body.images
      : req.body?.image ? [req.body.image] : [];
    const imageGallery = normalizeProductImages(providedImages);
    const imageUrl = imageGallery[0] ?? null;
    const details = normalizeProductDetails(req.body?.details);
    const sourceUrl = req.body?.sourceUrl ? String(req.body.sourceUrl).trim() : null;

    if (!name || !category || !Number.isFinite(priceCents) || priceCents < 0 || !Number.isInteger(stock) || stock < 0) {
      throw new ProblemError(400, 'urn:shop:invalid-product', 'Invalid Product Data', 'Valid name, category, non-negative price, and non-negative integer stock are required.');
    }

    const suffix = Date.now().toString(36).slice(-4);
    const baseSlug = makeSlug(name);
    const slug = `${baseSlug}-${suffix}`;
    const sku = (
      String(req.body?.sku ?? '').trim().toUpperCase() ||
      `${baseSlug.toUpperCase().slice(0, 18)}-${suffix.toUpperCase()}`
    );

    const product = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const ins = await client.query<DbProductRow>(
          `INSERT INTO products (
             sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock, rating,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10,
             $11, $12, $13, $14, $15::jsonb, $16::jsonb, $17, 5
           )
           RETURNING
             id, sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock, rating::text,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank, is_archived`,
          [
            sku,
            slug,
            name,
            description,
            category,
            platform,
            priceCents,
            prevPriceCents,
            stock,
            rating,
            tag,
            icon,
            theme,
            imageUrl,
            JSON.stringify(imageGallery),
            JSON.stringify(details),
            sourceUrl,
          ],
        );
        const row = ins.rows[0];
        if (stock > 0) {
          await client.query(
            "SELECT record_stock_movement($1, $2, $3, 'seed', NULL)",
            [Number(row.id), stock, stock],
          );
        }
        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: serializeProduct(row), writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    res.status(201).json({ product });
  } catch (err) {
    next(err);
  }
});

// 4. Update product details & reconcile stock movement in hash-chained ledger if stock changed
adminRouter.put('/products/:id', async (req, res, next) => {
  try {
    const product = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const pid = await resolveProductId(client, req.params.id);
        if (!pid) {
          throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'Product not found.');
        }

        const existingRes = await client.query<DbProductRow>(
          'SELECT * FROM products WHERE id = $1 FOR UPDATE',
          [pid],
        );
        const existing = existingRes.rows[0];

        const name = String(req.body?.name ?? existing.name).trim();
        const category = String(req.body?.category ?? existing.category).trim();
        const description = String(req.body?.description ?? existing.description).trim();
        const platform =
          req.body?.platform !== undefined
            ? String(req.body.platform).trim() || null
            : existing.platform;
        const priceCents =
          req.body?.price_cents !== undefined
            ? Math.round(Number(req.body.price_cents))
            : req.body?.price !== undefined
              ? Math.round(Number(req.body.price) * 100)
              : Number(existing.price_cents);
        const prevPriceCents =
          req.body?.previous_price_cents !== undefined
            ? req.body.previous_price_cents === null
              ? null
              : Math.round(Number(req.body.previous_price_cents))
            : req.body?.previousPrice !== undefined
              ? req.body.previousPrice
                ? Math.round(Number(req.body.previousPrice) * 100)
                : null
              : existing.previous_price_cents;
        const nextStock =
          req.body?.stock !== undefined
            ? Math.round(Number(req.body.stock))
            : Number(existing.stock);
        const rating =
          req.body?.rating !== undefined
            ? Math.min(5, Math.max(0, Number(req.body.rating)))
            : Number(existing.rating);
        const tag = String(req.body?.tag ?? existing.tag).trim() || 'NEW';
        const icon = String(req.body?.icon ?? existing.icon).trim() || '✦';
        const theme = String(req.body?.theme ?? existing.theme).trim() || 'violet';
        const imageGallery =
          req.body?.images !== undefined
            ? normalizeProductImages(req.body.images)
            : req.body?.image !== undefined
              ? normalizeProductImages(req.body.image ? [req.body.image] : [])
              : normalizeProductImages(
                  Array.isArray(existing.images_json) && existing.images_json.length > 0
                    ? existing.images_json
                    : existing.image_url ? [existing.image_url] : [],
                );
        const imageUrl = imageGallery[0] ?? null;
        const details = normalizeProductDetails(
          req.body?.details !== undefined ? req.body.details : existing.details_json,
        );
        const sourceUrl =
          req.body?.sourceUrl !== undefined
            ? String(req.body.sourceUrl).trim() || null
            : existing.source_url;

        if (!name || !category || priceCents < 0 || !Number.isInteger(nextStock) || nextStock < 0) {
          throw new ProblemError(400, 'urn:shop:invalid-product', 'Invalid Product Data', 'Product price and stock must be non-negative.');
        }

        const delta = nextStock - Number(existing.stock);
        const upd = await client.query<DbProductRow>(
          `UPDATE products
           SET name = $1, category = $2, description = $3, platform = $4,
               price_cents = $5, previous_price_cents = $6, stock = $7,
               rating = $8, tag = $9, icon = $10, theme = $11,
               image_url = $12, images_json = $13::jsonb, details_json = $14::jsonb,
               source_url = $15, updated_at = now()
           WHERE id = $16
           RETURNING
             id, sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock, rating::text,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank, is_archived`,
          [
            name,
            category,
            description,
            platform,
            priceCents,
            prevPriceCents,
            nextStock,
            rating,
            tag,
            icon,
            theme,
            imageUrl,
            JSON.stringify(imageGallery),
            JSON.stringify(details),
            sourceUrl,
            pid,
          ],
        );

        if (delta !== 0) {
          const reason = delta > 0 ? 'restock' : 'adjust';
          await client.query(
            'SELECT record_stock_movement($1, $2, $3, $4, NULL)',
            [pid, delta, nextStock, reason],
          );
        }

        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: serializeProduct(upd.rows[0]), writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    res.json({ product });
  } catch (err) {
    next(err);
  }
});

// 5. Atomic +/- stock adjustment from Admin Inventory table
adminRouter.patch('/products/:id/stock', async (req, res, next) => {
  try {
    const delta = Math.round(Number(req.body?.delta ?? 0));
    if (!Number.isInteger(delta) || delta === 0) {
      throw new ProblemError(400, 'urn:shop:invalid-stock-delta', 'Invalid Stock Delta', 'Stock delta must be a non-zero integer.');
    }

    const product = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const pid = await resolveProductId(client, req.params.id);
        if (!pid) {
          throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'Product not found.');
        }

        const cur = await client.query<{ stock: number }>(
          'SELECT stock FROM products WHERE id = $1 FOR UPDATE',
          [pid],
        );
        const currentStock = Number(cur.rows[0].stock);
        const nextStock = currentStock + delta;
        if (nextStock < 0) {
          throw new ProblemError(
            409,
            'urn:shop:negative-stock-prevented',
            'Negative Stock Prevented',
            'Stock cannot be reduced below 0 units.',
          );
        }

        const upd = await client.query<DbProductRow>(
          `UPDATE products
           SET stock = $1, updated_at = now()
           WHERE id = $2
           RETURNING
             id, sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock, rating::text,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank, is_archived`,
          [nextStock, pid],
        );

        await client.query(
          'SELECT record_stock_movement($1, $2, $3, $4, NULL)',
          [pid, delta, nextStock, delta > 0 ? 'restock' : 'adjust'],
        );

        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: serializeProduct(upd.rows[0]), writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    res.json({ product });
  } catch (err) {
    next(err);
  }
});

// 6. Archive product while preserving historical orders & SHA-256 ledger conservation!
adminRouter.delete('/products/:id', async (req, res, next) => {
  try {
    await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const pid = await resolveProductId(client, req.params.id);
        if (!pid) {
          throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'Product not found.');
        }

        const cur = await client.query<{ stock: number }>(
          'SELECT stock FROM products WHERE id = $1 FOR UPDATE',
          [pid],
        );
        const currentStock = Number(cur.rows[0].stock);
        if (currentStock > 0) {
          await client.query(
            "SELECT record_stock_movement($1, $2, 0, 'adjust', NULL)",
            [pid, -currentStock],
          );
        }

        await client.query(
          'UPDATE products SET stock = 0, is_archived = TRUE, updated_at = now() WHERE id = $1',
          [pid],
        );
        await client.query('DELETE FROM cart_items WHERE product_id = $1', [pid]);

        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: true, writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// 7. Full Mathematical & Cryptographic Reconciliation Audit (PDF §4 + Master Prompt §4/§5)
adminRouter.get('/audit', async (req, res, next) => {
  try {
    const format = String(req.query.format ?? 'json').toLowerCase();

    const report = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        // A. Walk entire SHA-256 stock_ledger from seq=1 (GENESIS) to tip
        const ledgerRes = await client.query<{
          seq: string;
          product_id: string;
          delta: number;
          balance_after: number;
          reason: string;
          order_id: string | null;
          prev_hash: string;
          entry_hash: string;
          created_at: string;
        }>(
          `SELECT seq, product_id, delta, balance_after, reason, order_id, prev_hash, entry_hash, created_at::text
           FROM stock_ledger
           ORDER BY seq ASC`,
        );

        let chainValid = true;
        let brokenAtSeq: number | null = null;
        let expectedPrev = 'GENESIS';
        let tipHash = 'GENESIS';
        const sumByProduct = new Map<number, number>();
        const latestBalanceByProduct = new Map<number, number>();
        const countByProduct = new Map<number, number>();

        for (const row of ledgerRes.rows) {
          const pid = Number(row.product_id);
          const delta = Number(row.delta);
          const bal = Number(row.balance_after);
          const ordPart = row.order_id !== null ? String(row.order_id) : 'none';
          const payload = `${expectedPrev}:${pid}:${delta}:${bal}:${row.reason}:${ordPart}`;
          const computed = crypto
            .createHash('sha256')
            .update(payload)
            .digest('hex');

          if (row.prev_hash !== expectedPrev || row.entry_hash !== computed) {
            if (chainValid) {
              chainValid = false;
              brokenAtSeq = Number(row.seq);
            }
          }
          expectedPrev = row.entry_hash;
          tipHash = row.entry_hash;
          sumByProduct.set(pid, (sumByProduct.get(pid) ?? 0) + delta);
          latestBalanceByProduct.set(pid, bal);
          countByProduct.set(pid, (countByProduct.get(pid) ?? 0) + 1);
        }

        // B. Per-product stock, sold units, and ledger reconciliation
        const prodRes = await client.query<{
          id: string;
          sku: string;
          name: string;
          category: string;
          price_cents: number;
          stock: number;
          is_archived: boolean;
          units_sold: string;
        }>(
          `SELECT
             p.id, p.sku, p.name, p.category, p.price_cents, p.stock, p.is_archived,
             COALESCE((
               SELECT SUM(oi.quantity)
               FROM order_items oi
               JOIN orders o ON o.id = oi.order_id
               WHERE oi.product_id = p.id AND o.status = 'confirmed'
             ), 0)::text AS units_sold
           FROM products p
           ORDER BY p.id ASC`,
        );

        let negativeStockCount = 0;
        let stockMismatchCount = 0;

        const inventoryAudit = prodRes.rows.map((p) => {
          const pid = Number(p.id);
          const stock = Number(p.stock);
          const ledgerSum = sumByProduct.get(pid) ?? 0;
          const entries = countByProduct.get(pid) ?? 0;
          const latestBal = entries > 0 ? latestBalanceByProduct.get(pid)! : 0;
          const nonNegative = stock >= 0;
          const matchesLedger = stock === ledgerSum && stock === latestBal;

          if (!nonNegative) negativeStockCount++;
          if (!matchesLedger) stockMismatchCount++;

          return {
            product_id: pid,
            sku: p.sku,
            name: p.name,
            category: p.category,
            price_cents: Number(p.price_cents),
            remaining_stock: stock,
            units_sold: Number(p.units_sold),
            ledger_delta_sum: ledgerSum,
            ledger_latest_balance: latestBal,
            ledger_entries: entries,
            is_archived: p.is_archived,
            invariant_ok: nonNegative && matchesLedger && chainValid,
          };
        });

        // C. Order totals conservation & provenance
        const ordersRes = await client.query<{
          id: string;
          order_number: string;
          customer_email: string;
          total_cents: number;
          computed_cents: string;
          item_units: string;
          served_by: string;
          accepted_by_db: string;
          commit_lsn: string | null;
          created_at: string;
        }>(
          `SELECT
             o.id, o.order_number, u.email AS customer_email,
             o.total_cents,
             COALESCE((SELECT SUM(oi.quantity * oi.unit_price_cents) FROM order_items oi WHERE oi.order_id = o.id), 0)::text AS computed_cents,
             COALESCE((SELECT SUM(oi.quantity) FROM order_items oi WHERE oi.order_id = o.id), 0)::text AS item_units,
             o.served_by,
             host(o.accepted_by_db) AS accepted_by_db,
             o.commit_lsn,
             o.created_at::text
           FROM orders o
           JOIN users u ON u.id = o.user_id
           WHERE o.status = 'confirmed'
           ORDER BY o.id DESC`,
        );

        let orderTotalMismatchCount = 0;
        const ordersAudit = ordersRes.rows.map((o) => {
          const total = Number(o.total_cents);
          const computed = Number(o.computed_cents);
          const ok = total === computed;
          if (!ok) orderTotalMismatchCount++;
          return {
            order_id: Number(o.id),
            order_number: o.order_number,
            customer_email: o.customer_email,
            item_units: Number(o.item_units),
            total_cents: total,
            total_dzd: Math.round(total / 100),
            computed_cents: computed,
            total_invariant_ok: ok,
            served_by: o.served_by,
            accepted_by_db: o.accepted_by_db,
            commit_lsn: o.commit_lsn,
            created_at: new Date(o.created_at).toISOString(),
          };
        });

        const globalPass =
          chainValid &&
          negativeStockCount === 0 &&
          stockMismatchCount === 0 &&
          orderTotalMismatchCount === 0;

        return {
          status: globalPass ? 'PASS' : 'FAIL',
          generated_at_utc: new Date().toISOString(),
          invariants: {
            I1_no_negative_stock: negativeStockCount === 0,
            I2_stock_equals_ledger_sum: stockMismatchCount === 0,
            I3_order_totals_match_items: orderTotalMismatchCount === 0,
            I4_sha256_hash_chain_intact: chainValid,
          },
          ledger: {
            total_entries: ledgerRes.rows.length,
            chain_valid: chainValid,
            broken_at_seq: brokenAtSeq,
            tip_hash: tipHash,
          },
          summary: {
            total_products: inventoryAudit.length,
            total_remaining_stock: inventoryAudit.reduce((s, i) => s + i.remaining_stock, 0),
            total_units_sold: inventoryAudit.reduce((s, i) => s + i.units_sold, 0),
            total_confirmed_orders: ordersAudit.length,
            total_revenue_cents: ordersAudit.reduce((s, o) => s + o.total_cents, 0),
            total_revenue_dzd: Math.round(
              ordersAudit.reduce((s, o) => s + o.total_cents, 0) / 100,
            ),
          },
          inventory: inventoryAudit,
          orders: ordersAudit,
        };
      },
    );

    if (format === 'csv') {
      const lines: string[] = [];
      lines.push('# SECTION 1: INVENTORY & SHA-256 LEDGER RECONCILIATION');
      lines.push(
        [
          'sku',
          'name',
          'category',
          'price_cents',
          'remaining_stock',
          'units_sold',
          'ledger_delta_sum',
          'ledger_latest_balance',
          'invariant_status',
        ].join(','),
      );
      for (const item of report.inventory) {
        lines.push(
          [
            csvEscape(item.sku),
            csvEscape(item.name),
            csvEscape(item.category),
            item.price_cents,
            item.remaining_stock,
            item.units_sold,
            item.ledger_delta_sum,
            item.ledger_latest_balance,
            item.invariant_ok ? 'PASS' : 'FAIL',
          ].join(','),
        );
      }
      lines.push('');
      lines.push('# SECTION 2: CONFIRMED ORDERS & DISTRIBUTED PROVENANCE');
      lines.push(
        [
          'order_number',
          'customer_email',
          'item_units',
          'total_cents',
          'served_by_app',
          'accepted_by_db',
          'commit_wal_lsn',
          'created_at',
        ].join(','),
      );
      for (const ord of report.orders) {
        lines.push(
          [
            csvEscape(ord.order_number),
            csvEscape(ord.customer_email),
            ord.item_units,
            ord.total_cents,
            csvEscape(ord.served_by),
            csvEscape(ord.accepted_by_db),
            csvEscape(ord.commit_lsn ?? ''),
            csvEscape(ord.created_at),
          ].join(','),
        );
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="pixel-jinx-audit-${Date.now()}.csv"`,
      );
      res.send(lines.join('\n') + '\n');
      return;
    }

    res.json(report);
  } catch (err) {
    next(err);
  }
});
