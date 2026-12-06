import { Router } from 'express';
import type pg from 'pg';
import { requireAuth } from '../auth.js';
import { dbTopology } from '../db.js';
import { ProblemError } from '../problem.js';
import { resolveProductId, serializeProduct, type DbProductRow } from './catalog.js';

async function fetchUserCart(client: pg.PoolClient, userId: number) {
  const q = await client.query<DbProductRow & { quantity: number }>(
    `SELECT
       c.quantity,
       p.id, p.sku, p.slug, p.name, p.description, p.category, p.platform,
       p.price_cents, p.previous_price_cents, p.stock, p.rating::text,
       p.tag, p.icon, p.theme, p.image_url, p.images_json, p.details_json, p.source_url, p.featured_rank, p.is_archived
     FROM cart_items c
     JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1 AND p.is_archived = FALSE
     ORDER BY p.id ASC`,
    [userId],
  );
  const items = q.rows.map((row) => {
    const product = serializeProduct(row);
    const quantity = Number(row.quantity);
    return {
      product_id: product.id,
      sku: product.sku,
      quantity,
      unit_price_cents: product.price_cents,
      line_total_cents: product.price_cents * quantity,
      product,
    };
  });
  const total_cents = items.reduce((acc, i) => acc + i.line_total_cents, 0);
  const total_quantity = items.reduce((acc, i) => acc + i.quantity, 0);
  return {
    items,
    total_quantity,
    total_cents,
    total_dzd: Math.round(total_cents / 100),
  };
}

export const cartRouter = Router();

cartRouter.use(requireAuth);

cartRouter.get('/', async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const cart = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      (client) => fetchUserCart(client, uid),
    );
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

// Idempotent absolute-quantity cart mutation: PUT /api/cart/:productId { quantity: 0..99 }
cartRouter.put('/:productId', async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const rawQty = Number(req.body?.quantity);
    if (!Number.isInteger(rawQty) || rawQty < 0 || rawQty > 99) {
      throw new ProblemError(
        400,
        'urn:shop:invalid-quantity',
        'Invalid Cart Quantity',
        'Quantity must be an integer between 0 and 99.',
      );
    }

    const cart = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const pid = await resolveProductId(client, req.params.productId);
        if (!pid) {
          throw new ProblemError(
            404,
            'urn:shop:product-not-found',
            'Product Not Found',
            `Product '${req.params.productId}' does not exist.`,
          );
        }

        if (rawQty === 0) {
          await client.query(
            'DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2',
            [uid, pid],
          );
        } else {
          const prodRes = await client.query<{ stock: number; name: string; sku: string }>(
            'SELECT stock, name, sku FROM products WHERE id = $1 AND is_archived = FALSE',
            [pid],
          );
          const prod = prodRes.rows[0];
          if (!prod) {
            throw new ProblemError(404, 'urn:shop:product-not-found', 'Product Not Found', 'Product unavailable.');
          }
          if (rawQty > Number(prod.stock)) {
            throw new ProblemError(
              409,
              'urn:shop:insufficient-stock',
              'Insufficient Available Stock',
              `Only ${prod.stock} unit(s) of ${prod.name} (${prod.sku}) currently available.`,
              { extra: { available_stock: Number(prod.stock), sku: prod.sku } },
            );
          }

          await client.query(
            `INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (user_id, product_id)
             DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()`,
            [uid, pid, rawQty],
          );
        }

        const snapshot = await fetchUserCart(client, uid);
        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: snapshot, writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });

    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.delete('/:productId', async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const cart = await dbTopology.withWriteClient(res, async (client) => {
      await client.query('BEGIN');
      try {
        const pid = await resolveProductId(client, req.params.productId);
        if (pid) {
          await client.query(
            'DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2',
            [uid, pid],
          );
        }
        const snapshot = await fetchUserCart(client, uid);
        const lsnRes = await client.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
        await client.query('COMMIT');
        return { result: snapshot, writeLsn: lsnRes.rows[0]?.lsn };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    });
    res.json(cart);
  } catch (err) {
    next(err);
  }
});
