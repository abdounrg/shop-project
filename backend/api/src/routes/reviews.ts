import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { dbTopology } from '../db.js';
import { ProblemError } from '../problem.js';
import { resolveProductId } from './catalog.js';

interface ReviewRow {
  id: string;
  display_name: string;
  rating: number;
  body: string;
  created_at: string;
}

export const reviewsRouter = Router();

reviewsRouter.get('/products/:idOrSku', async (req, res, next) => {
  try {
    const result = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const productId = await resolveProductId(client, req.params.idOrSku);
        if (!productId) return null;

        const summary = await client.query<{ count: string; average: string | null }>(
          `SELECT COUNT(*)::text AS count, ROUND(AVG(r.rating), 1)::text AS average
           FROM product_reviews r
           WHERE r.product_id = $1
             AND EXISTS (
               SELECT 1 FROM orders o
               JOIN order_items oi ON oi.order_id = o.id
               WHERE o.user_id = r.user_id
                 AND oi.product_id = r.product_id
                 AND o.status IN ('confirmed', 'preparing', 'shipped', 'delivered')
             )`,
          [productId],
        );
        const reviews = await client.query<ReviewRow>(
          `SELECT r.id::text, u.display_name, r.rating, r.body, r.created_at::text
           FROM product_reviews r
           JOIN users u ON u.id = r.user_id
           WHERE r.product_id = $1
             AND EXISTS (
               SELECT 1 FROM orders o
               JOIN order_items oi ON oi.order_id = o.id
               WHERE o.user_id = r.user_id
                 AND oi.product_id = r.product_id
                 AND o.status IN ('confirmed', 'preparing', 'shipped', 'delivered')
             )
           ORDER BY r.created_at DESC, r.id DESC
           LIMIT 100`,
          [productId],
        );

        return {
          count: Number(summary.rows[0]?.count ?? 0),
          average: Number(summary.rows[0]?.average ?? 0),
          reviews: reviews.rows.map((review) => ({
            id: Number(review.id),
            customer_name: review.display_name,
            rating: Number(review.rating),
            body: review.body,
            created_at: new Date(review.created_at).toISOString(),
            verified_purchase: true,
          })),
        };
      },
    );

    if (!result) {
      throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'This product is not available.');
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

reviewsRouter.post('/products/:idOrSku', requireAuth, async (req, res, next) => {
  try {
    const rating = Number(req.body?.rating);
    const body = String(req.body?.body ?? '').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || body.length < 10 || body.length > 1200) {
      throw new ProblemError(400, 'urn:shop:invalid-review', 'Invalid Review', 'Choose one to five stars and write a review between 10 and 1200 characters.');
    }

    const userId = Number(req.user!.sub);
    const review = await dbTopology.withWriteClient(res, async (client) => {
      const productId = await resolveProductId(client, req.params.idOrSku);
      if (!productId) {
        throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'This product is not available.');
      }

      const purchase = await client.query<{ eligible: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM orders o
           JOIN order_items oi ON oi.order_id = o.id
           WHERE o.user_id = $1
             AND oi.product_id = $2
             AND o.status IN ('confirmed', 'preparing', 'shipped', 'delivered')
         ) AS eligible`,
        [userId, productId],
      );
      if (!purchase.rows[0]?.eligible) {
        throw new ProblemError(403, 'urn:shop:verified-purchase-required', 'Verified Purchase Required', 'You can review this item after an admin confirms an order containing it.');
      }

      const saved = await client.query<ReviewRow>(
        `INSERT INTO product_reviews (product_id, user_id, rating, body)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (product_id, user_id)
         DO UPDATE SET rating = EXCLUDED.rating, body = EXCLUDED.body, updated_at = now()
         RETURNING id::text, (SELECT display_name FROM users WHERE id = $2) AS display_name,
                   rating, body, created_at::text`,
        [productId, userId, rating, body],
      );
      const row = saved.rows[0];
      const lsn = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
      return {
        result: {
          id: Number(row.id),
          customer_name: row.display_name,
          rating: Number(row.rating),
          body: row.body,
          created_at: new Date(row.created_at).toISOString(),
          verified_purchase: true,
        },
        writeLsn: lsn.rows[0]?.lsn,
      };
    });

    res.status(201).json({ review });
  } catch (err) {
    next(err);
  }
});
