import crypto from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { config } from '../config.js';
import { requireAuth } from '../auth.js';
import { dbTopology } from '../db.js';
import { getDeliveryFeeQuote } from '../delivery-pricing.js';
import { metrics } from '../metrics.js';
import { getRequestId, ProblemError } from '../problem.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ExpectedItem {
  product_id: number;
  quantity: number;
}

export interface DbOrderHeaderRow {
  id: string;
  order_number: string;
  user_id: string;
  customer_name: string;
  customer_email: string;
  idempotency_key: string;
  request_hash: string;
  status: string;
  fulfillment_json: unknown;
  status_history_json: unknown;
  total_cents: number;
  served_by: string;
  accepted_by_db: string;
  commit_lsn: string | null;
  created_at: string;
}

export interface DbOrderItemRow {
  order_id: string;
  product_id: string;
  product_sku: string;
  product_name: string;
  product_icon: string;
  quantity: number;
  unit_price_cents: number;
}

export function serializeOrder(
  head: DbOrderHeaderRow,
  items: DbOrderItemRow[],
) {
  const cleanDbIp = String(head.accepted_by_db).replace(/\/\d+$/, '');
  return {
    id: head.order_number,
    numeric_id: Number(head.id),
    order_number: head.order_number,
    idempotency_key: head.idempotency_key,
    status: head.status,
    raw_status: head.status,
    fulfillment:
      head.fulfillment_json && typeof head.fulfillment_json === 'object'
        ? head.fulfillment_json
        : {},
    status_history: Array.isArray(head.status_history_json)
      ? head.status_history_json
      : [],
    total_cents: Number(head.total_cents),
    total: Math.round(Number(head.total_cents) / 100),
    served_by: head.served_by,
    accepted_by_db: cleanDbIp,
    commit_lsn: head.commit_lsn,
    createdAt: new Date(head.created_at).toISOString(),
    created_at: new Date(head.created_at).toISOString(),
    customer: {
      name: head.customer_name,
      email: head.customer_email,
    },
    items: items.map((it) => ({
      productId: String(it.product_id),
      product_id: Number(it.product_id),
      sku: it.product_sku,
      name: it.product_name,
      icon: it.product_icon,
      quantity: Number(it.quantity),
      unit_price_cents: Number(it.unit_price_cents),
      unit_price_dzd: Math.round(Number(it.unit_price_cents) / 100),
    })),
  };
}

export async function loadSerializedOrder(client: pg.PoolClient, orderId: number) {
  const h = await client.query<DbOrderHeaderRow>(
    `SELECT
       o.id, o.order_number, o.user_id,
       u.display_name AS customer_name, u.email AS customer_email,
       o.idempotency_key::text, o.request_hash, o.status, o.total_cents,
       o.fulfillment_json, o.status_history_json,
       o.served_by, host(o.accepted_by_db) AS accepted_by_db,
       o.commit_lsn, o.created_at::text
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [orderId],
  );
  if (!h.rows[0]) return null;
  const items = await client.query<DbOrderItemRow>(
    `SELECT order_id, product_id, product_sku, product_name, product_icon, quantity, unit_price_cents
     FROM order_items
     WHERE order_id = $1
     ORDER BY product_id ASC`,
    [orderId],
  );
  return serializeOrder(h.rows[0], items.rows);
}

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.get('/delivery-fee', async (req, res, next) => {
  try {
    const wilayaCode =
      typeof req.query.wilaya_code === 'string'
        ? req.query.wilaya_code.trim()
        : '';
    const quote = await dbTopology.withReadClient(
      res,
      req.header('x-min-lsn'),
      (client) => getDeliveryFeeQuote(client, wilayaCode),
    );
    if (!quote) {
      throw new ProblemError(
        400,
        'urn:shop:invalid-delivery-wilaya',
        'Invalid Delivery Wilaya',
        'Choose a supported Algerian wilaya to calculate the delivery estimate.',
      );
    }
    res.json(quote);
  } catch (err) {
    next(err);
  }
});

ordersRouter.get('/', async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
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
           WHERE o.user_id = $1 AND o.status <> 'processing'
           ORDER BY o.created_at DESC, o.id DESC`,
          [uid],
        );
        if (heads.rows.length === 0) return [];
        const ids = heads.rows.map((r) => Number(r.id));
        const itemsRes = await client.query<DbOrderItemRow>(
          `SELECT order_id, product_id, product_sku, product_name, product_icon, quantity, unit_price_cents
           FROM order_items
           WHERE order_id = ANY($1::bigint[])
           ORDER BY product_id ASC`,
          [ids],
        );
        const byOrder = new Map<string, DbOrderItemRow[]>();
        for (const row of itemsRes.rows) {
          const list = byOrder.get(String(row.order_id)) ?? [];
          list.push(row);
          byOrder.set(String(row.order_id), list);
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

ordersRouter.post('/', async (req, res, next) => {
  try {
    const uid = Number(req.user!.sub);
    const idempotencyKey = (req.header('idempotency-key') ?? '').trim();
    if (!UUID_REGEX.test(idempotencyKey)) {
      throw new ProblemError(
        400,
        'urn:shop:missing-idempotency-key',
        'Valid UUID Idempotency-Key Header Required',
        'POST /api/orders requires an Idempotency-Key HTTP header formatted as a UUID.',
      );
    }

    const rawItems = Array.isArray(req.body?.expected_items)
      ? (req.body.expected_items as Array<{ product_id?: unknown; productId?: unknown; quantity?: unknown }>)
      : [];
    const expectedTotalCents = Number(req.body?.expected_total_cents);
    const rawFulfillment =
      req.body?.fulfillment && typeof req.body.fulfillment === 'object'
        ? (req.body.fulfillment as Record<string, unknown>)
        : null;
    const deliveryQuote = rawFulfillment
      ? await dbTopology.withReadClient(
          res,
          req.header('x-min-lsn'),
          (client) =>
            getDeliveryFeeQuote(
              client,
              String(rawFulfillment.wilaya_code ?? '').trim(),
            ),
        )
      : null;
    const fulfillment = rawFulfillment
      ? {
          phone: String(rawFulfillment.phone ?? '').trim(),
          wilaya: String(rawFulfillment.wilaya ?? '').trim(),
          wilaya_code: String(rawFulfillment.wilaya_code ?? '').trim(),
          commune: String(rawFulfillment.commune ?? '').trim(),
          commune_code: String(rawFulfillment.commune_code ?? '').trim(),
          address: String(rawFulfillment.address ?? '').trim(),
          shipping_method: String(rawFulfillment.shipping_method ?? ''),
          payment_method: String(rawFulfillment.payment_method ?? ''),
          delivery_fee_cents: deliveryQuote?.delivery_fee_cents ?? null,
          delivery_fee_note: deliveryQuote?.delivery_fee_note ?? '',
        }
      : null;

    if (
      rawItems.length === 0 ||
      !Number.isInteger(expectedTotalCents) ||
      expectedTotalCents < 0 ||
      !fulfillment ||
      !deliveryQuote ||
      fulfillment.phone.length < 7 ||
      fulfillment.phone.length > 32 ||
      !fulfillment.wilaya ||
      !fulfillment.commune ||
      fulfillment.commune.length > 100 ||
      Boolean(fulfillment.wilaya_code) !== Boolean(fulfillment.commune_code) ||
      (fulfillment.wilaya_code !== '' && !/^(0[1-9]|[1-6][0-9])$/.test(fulfillment.wilaya_code)) ||
      (fulfillment.commune_code !== '' && !/^\d{4}$/.test(fulfillment.commune_code)) ||
      !fulfillment.address ||
      fulfillment.address.length > 240 ||
      !['home_delivery', 'desk_delivery'].includes(fulfillment.shipping_method) ||
      fulfillment.payment_method !== 'cash_on_delivery'
    ) {
      throw new ProblemError(
        400,
        'urn:shop:invalid-order-payload',
        'Invalid Checkout Payload',
        'Checkout requires expected_items, an integer expected_total_cents, a supported Algerian delivery wilaya, a valid address, and cash on delivery.',
      );
    }

    const mergedMap = new Map<number, number>();
    for (const entry of rawItems) {
      const pid = Number(entry.product_id ?? entry.productId);
      const qty = Number(entry.quantity);
      if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(qty) || qty <= 0 || qty > 99) {
        throw new ProblemError(
          400,
          'urn:shop:invalid-order-item',
          'Invalid Order Line Item',
          'Each item must specify a positive integer product_id and quantity (1..99).',
        );
      }
      mergedMap.set(pid, (mergedMap.get(pid) ?? 0) + qty);
    }

    const normalizedItems: ExpectedItem[] = Array.from(mergedMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([product_id, quantity]) => ({ product_id, quantity }));

    const canonicalPayload = JSON.stringify({
      expected_items: normalizedItems,
      expected_total_cents: expectedTotalCents,
      fulfillment,
    });
    const requestHash = crypto
      .createHash('sha256')
      .update(canonicalPayload)
      .digest('hex');
    const requestId = (res.getHeader('X-Request-ID') as string) || getRequestId(req);

    const outcome = await dbTopology.withWriteClient(res, async (client) => {
      let inTx = false;
      await client.query('BEGIN');
      inTx = true;
      try {
        // 1. Bounded transaction & lock timeouts + PostgreSQL pg_stat_activity correlation
        await client.query("SET LOCAL lock_timeout = '3s'");
        await client.query("SET LOCAL statement_timeout = '5s'");
        await client.query("SELECT set_config('application_name', $1, true)", [
          `${config.appId}:${requestId.slice(0, 36)}`,
        ]);

        const candidateOrderNumber = `PJ-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        // 3. Atomic Idempotency Claim (blocks concurrent duplicate requests until winner commits)
        const claim = await client.query<{ id: string; order_number: string }>(
          `INSERT INTO orders (
             order_number, user_id, idempotency_key, request_hash,
             status, served_by, accepted_by_db
           ) VALUES (
             $1, $2, $3::uuid, $4,
             'processing', $5, COALESCE(inet_server_addr(), '127.0.0.1'::inet)
           )
           ON CONFLICT (user_id, idempotency_key) DO NOTHING
           RETURNING id, order_number`,
          [candidateOrderNumber, uid, idempotencyKey, requestHash, config.appId],
        );

        if (!claim.rowCount || claim.rowCount === 0) {
          await client.query('ROLLBACK');
          inTx = false;
          const existingRes = await client.query<{
            id: string;
            request_hash: string;
            status: string;
            commit_lsn: string | null;
          }>(
            `SELECT id, request_hash, status, commit_lsn
             FROM orders
             WHERE user_id = $1 AND idempotency_key = $2::uuid`,
            [uid, idempotencyKey],
          );
          const existing = existingRes.rows[0];
          if (!existing) {
            throw new ProblemError(409, 'urn:shop:idempotency-race', 'Concurrent Request Retry', 'Please retry the request.');
          }
          if (existing.request_hash !== requestHash) {
            metrics.checkoutOutcomes.inc({ outcome: 'payload_mismatch' });
            throw new ProblemError(
              422,
              'urn:shop:idempotency-payload-mismatch',
              'Idempotency-Key Reused With Different Payload',
              'The provided Idempotency-Key was already used for a checkout request with different items or total.',
            );
          }
          if (existing.status !== 'processing') {
            const replayedOrder = await loadSerializedOrder(client, Number(existing.id));
            metrics.idempotentReplays.inc();
            metrics.checkoutOutcomes.inc({ outcome: 'replayed' });
            return {
              result: { replayed: true, order: replayedOrder! },
              writeLsn: existing.commit_lsn,
            };
          }
          throw new ProblemError(
            409,
            'urn:shop:order-not-confirmable',
            'Order Processing Conflict',
            `Existing order with this Idempotency-Key is in state '${existing.status}'.`,
          );
        }

        const orderId = Number(claim.rows[0].id);

        // 4. Lock user's cart rows in deterministic product_id order
        const cartRes = await client.query<{ product_id: string; quantity: number }>(
          `SELECT product_id, quantity
           FROM cart_items
           WHERE user_id = $1
           ORDER BY product_id ASC
           FOR UPDATE`,
          [uid],
        );

        if (cartRes.rows.length === 0) {
          metrics.checkoutOutcomes.inc({ outcome: 'empty_cart' });
          throw new ProblemError(
            400,
            'urn:shop:empty-cart',
            'Shopping Bag Is Empty',
            'Cannot place an order with an empty shopping bag.',
          );
        }

        const cartItems = cartRes.rows.map((r) => ({
          product_id: Number(r.product_id),
          quantity: Number(r.quantity),
        }));

        const sameLength = cartItems.length === normalizedItems.length;
        const cartMatches =
          sameLength &&
          cartItems.every(
            (ci, idx) =>
              ci.product_id === normalizedItems[idx].product_id &&
              ci.quantity === normalizedItems[idx].quantity,
          );

        if (!cartMatches) {
          metrics.checkoutOutcomes.inc({ outcome: 'cart_changed' });
          throw new ProblemError(
            409,
            'urn:shop:cart-changed',
            'Shopping Bag Changed Since Review',
            'Your shopping bag items changed before confirmation. Please review the updated bag and confirm again.',
          );
        }

        // 5. Global-Order Row Lock on products (ORDER BY id ASC => ZERO deadlocks possible!)
        const productIds = normalizedItems.map((i) => i.product_id);
        const prodRes = await client.query<{
          id: string;
          sku: string;
          name: string;
          icon: string;
          price_cents: number;
          stock: number;
        }>(
          `SELECT id, sku, name, icon, price_cents, stock
           FROM products
           WHERE id = ANY($1::bigint[]) AND is_archived = FALSE
           ORDER BY id ASC
           FOR UPDATE`,
          [productIds],
        );

        if (prodRes.rows.length !== normalizedItems.length) {
          metrics.checkoutOutcomes.inc({ outcome: 'missing_product' });
          throw new ProblemError(
            409,
            'urn:shop:product-unavailable',
            'Product No Longer Available',
            'One or more items in your bag are no longer available in the active catalog.',
          );
        }

        // 6. Validate stock >= requested_qty and exact total_cents
        const shortSkus: Array<{ sku: string; name: string; requested: number; available: number }> = [];
        let computedTotalCents = 0;

        for (let i = 0; i < normalizedItems.length; i++) {
          const reqItem = normalizedItems[i];
          const dbProd = prodRes.rows[i]; // Both sorted strictly by product id ASC
          const avail = Number(dbProd.stock);
          const unitCents = Number(dbProd.price_cents);
          if (avail < reqItem.quantity) {
            shortSkus.push({
              sku: dbProd.sku,
              name: dbProd.name,
              requested: reqItem.quantity,
              available: avail,
            });
          }
          computedTotalCents += reqItem.quantity * unitCents;
        }

        if (shortSkus.length > 0) {
          metrics.checkoutOutcomes.inc({ outcome: 'out_of_stock' });
          const summary = shortSkus
            .map((s) => `${s.sku} (requested ${s.requested}, available ${s.available})`)
            .join(', ');
          throw new ProblemError(
            409,
            'urn:shop:out-of-stock',
            'Insufficient Stock',
            `Insufficient stock for: ${summary}.`,
            { extra: { short_skus: shortSkus } },
          );
        }

        if (computedTotalCents !== expectedTotalCents) {
          metrics.checkoutOutcomes.inc({ outcome: 'price_changed' });
          throw new ProblemError(
            409,
            'urn:shop:price-changed',
            'Catalog Price Updated',
            `Order total changed from ${expectedTotalCents} to ${computedTotalCents} centimes. Please review updated total.`,
            { extra: { actual_total_cents: computedTotalCents, expected_total_cents: expectedTotalCents } },
          );
        }

        // 7. Decrement stock, insert order_items, append SHA-256 hash-chained stock_ledger, clear ordered cart items
        for (let i = 0; i < normalizedItems.length; i++) {
          const reqItem = normalizedItems[i];
          const dbProd = prodRes.rows[i];
          const pid = Number(dbProd.id);
          const nextStock = Number(dbProd.stock) - reqItem.quantity;

          await client.query(
            'UPDATE products SET stock = $1, updated_at = now() WHERE id = $2',
            [nextStock, pid],
          );

          await client.query(
            `INSERT INTO order_items (
               order_id, product_id, product_sku, product_name, product_icon,
               quantity, unit_price_cents
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              orderId,
              pid,
              dbProd.sku,
              dbProd.name,
              dbProd.icon,
              reqItem.quantity,
              Number(dbProd.price_cents),
            ],
          );

          await client.query(
            "SELECT record_stock_movement($1, $2, $3, 'order', $4)",
            [pid, -reqItem.quantity, nextStock, orderId],
          );
        }

        await client.query(
          'DELETE FROM cart_items WHERE user_id = $1 AND product_id = ANY($2::bigint[])',
          [uid, productIds],
        );

        const lsnRes = await client.query<{ lsn: string }>(
          'SELECT pg_current_wal_lsn()::text AS lsn',
        );
        const commitLsn = lsnRes.rows[0]?.lsn ?? null;

        await client.query(
          `UPDATE orders
           SET status = 'pending',
               total_cents = $1,
               fulfillment_json = $2::jsonb,
               status_history_json = jsonb_build_array(jsonb_build_object(
                 'status', 'pending',
                 'message', 'Order received; waiting for store confirmation',
                 'created_at', now()
               )),
               updated_at = now(),
               commit_lsn = $3
           WHERE id = $4`,
          [computedTotalCents, JSON.stringify(fulfillment), commitLsn, orderId],
        );

        const confirmedOrder = await loadSerializedOrder(client, orderId);
        await client.query('COMMIT');
        inTx = false;
        metrics.checkoutOutcomes.inc({ outcome: 'pending' });

        return {
          result: { replayed: false, order: confirmedOrder! },
          writeLsn: commitLsn,
        };
      } catch (e) {
        if (inTx) await client.query('ROLLBACK');
        throw e;
      }
    });

    if (outcome.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(200).json({ replayed: true, order: outcome.order });
      return;
    }

    res.status(201).json({ replayed: false, order: outcome.order });
  } catch (err) {
    next(err);
  }
});
