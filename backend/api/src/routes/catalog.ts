import { Router } from 'express';
import type pg from 'pg';
import { dbTopology } from '../db.js';
import { ProblemError } from '../problem.js';

export interface DbProductRow {
  id: string;
  sku: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  platform: string | null;
  price_cents: number;
  previous_price_cents: number | null;
  stock: number;
  rating: string;
  tag: string;
  icon: string;
  theme: string;
  image_url: string | null;
  images_json: unknown;
  details_json: unknown;
  review_count?: number;
  source_url: string | null;
  featured_rank: number;
  is_archived: boolean;
}

export function serializeProduct(row: DbProductRow) {
  return {
    id: Number(row.id),
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    platform: row.platform ?? undefined,
    price_cents: Number(row.price_cents),
    previous_price_cents:
      row.previous_price_cents !== null ? Number(row.previous_price_cents) : undefined,
    price: Math.round(Number(row.price_cents) / 100),
    previousPrice:
      row.previous_price_cents !== null
        ? Math.round(Number(row.previous_price_cents) / 100)
        : undefined,
    stock: Number(row.stock),
    rating: Number(row.rating),
    review_count: Number(row.review_count ?? 0),
    tag: row.tag,
    icon: row.icon,
    theme: row.theme,
    image: row.image_url ?? undefined,
    images: Array.isArray(row.images_json) ? row.images_json : [],
    details:
      row.details_json && typeof row.details_json === 'object'
        ? row.details_json
        : {},
    sourceUrl: row.source_url ?? undefined,
    featured_rank: Number(row.featured_rank),
  };
}

export async function resolveProductId(
  client: pg.PoolClient,
  idOrSku: string,
): Promise<number | null> {
  const trimmed = idOrSku.trim();
  if (/^\d+$/.test(trimmed)) {
    const q = await client.query<{ id: string }>(
      'SELECT id FROM products WHERE id = $1 AND is_archived = FALSE',
      [Number(trimmed)],
    );
    if (q.rows[0]) return Number(q.rows[0].id);
  }
  const q = await client.query<{ id: string }>(
    'SELECT id FROM products WHERE (upper(sku) = upper($1) OR lower(slug) = lower($1)) AND is_archived = FALSE LIMIT 1',
    [trimmed],
  );
  return q.rows[0] ? Number(q.rows[0].id) : null;
}

export const catalogRouter = Router();

catalogRouter.get('/', async (req, res, next) => {
  try {
    const excludeFixtures = req.query.exclude_fixtures === 'true';
    const products = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const q = await client.query<DbProductRow>(
          `SELECT
             id, sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock,
             COALESCE(review_summary.average_rating, 0)::text AS rating,
             COALESCE(review_summary.review_count, 0)::int AS review_count,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank, is_archived
           FROM products p
           LEFT JOIN LATERAL (
             SELECT ROUND(AVG(r.rating), 1) AS average_rating, COUNT(*) AS review_count
             FROM product_reviews r
             WHERE r.product_id = p.id
               AND EXISTS (
                 SELECT 1 FROM orders o
                 JOIN order_items oi ON oi.order_id = o.id
                 WHERE o.user_id = r.user_id
                   AND oi.product_id = r.product_id
                   AND o.status IN ('confirmed', 'preparing', 'shipped', 'delivered')
               )
           ) review_summary ON TRUE
           WHERE p.is_archived = FALSE
             AND ($1::boolean = FALSE OR p.category <> 'Lab Fixtures')
           ORDER BY p.featured_rank ASC, p.id ASC`,
          [excludeFixtures],
        );
        return q.rows.map(serializeProduct);
      },
    );
    res.json({ products, count: products.length });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get('/:idOrSku', async (req, res, next) => {
  try {
    const key = req.params.idOrSku;
    const product = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      async (client) => {
        const pid = await resolveProductId(client, key);
        if (!pid) return null;
        const q = await client.query<DbProductRow>(
          `SELECT
             id, sku, slug, name, description, category, platform,
             price_cents, previous_price_cents, stock,
             COALESCE(review_summary.average_rating, 0)::text AS rating,
             COALESCE(review_summary.review_count, 0)::int AS review_count,
             tag, icon, theme, image_url, images_json, details_json, source_url, featured_rank, is_archived
           FROM products p
           LEFT JOIN LATERAL (
             SELECT ROUND(AVG(r.rating), 1) AS average_rating, COUNT(*) AS review_count
             FROM product_reviews r
             WHERE r.product_id = p.id
               AND EXISTS (
                 SELECT 1 FROM orders o
                 JOIN order_items oi ON oi.order_id = o.id
                 WHERE o.user_id = r.user_id
                   AND oi.product_id = r.product_id
                   AND o.status IN ('confirmed', 'preparing', 'shipped', 'delivered')
               )
           ) review_summary ON TRUE
           WHERE p.id = $1`,
          [pid],
        );
        return q.rows[0] ? serializeProduct(q.rows[0]) : null;
      },
    );
    if (!product) {
      throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', `No active product matches '${key}'.`);
    }
    res.json({ product });
  } catch (err) {
    next(err);
  }
});
