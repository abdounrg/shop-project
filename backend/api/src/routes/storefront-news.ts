import { Router } from 'express';
import { dbTopology } from '../db.js';

interface StorefrontNewsRow {
  id: string;
  title: string;
  subtitle: string;
  image_url: string;
  product_id: string | null;
}

function serializeStory(row: StorefrontNewsRow) {
  return {
    id: String(row.id),
    title: row.title,
    subtitle: row.subtitle,
    image: row.image_url,
    ...(row.product_id ? { productId: Number(row.product_id) } : {}),
  };
}

export const storefrontNewsRouter = Router();

storefrontNewsRouter.get('/', async (req, res, next) => {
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

export { serializeStory, type StorefrontNewsRow };
