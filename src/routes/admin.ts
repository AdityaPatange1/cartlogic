import { Router } from 'express';
import type { Config } from '../config.ts';
import type { DB } from '../db/index.ts';
import { AppError } from '../errors.ts';
import { listOrders } from '../services/orders.ts';
import { updateProduct } from '../services/products.ts';
import { optionalNonNegativeInt, parseBody } from '../validation.ts';

/**
 * Administrative operations. Everything under /admin is treated as privileged. Authentication is
 * out of scope for this exercise; in production this router would sit behind an auth middleware.
 */
export function adminRoutes(db: DB, _config: Config): Router {
  const router = Router();

  router.patch('/products/:productId', (req, res) => {
    const body = parseBody(req.body, ['priceCents', 'inventory']);
    const priceCents = optionalNonNegativeInt(body, 'priceCents');
    const inventory = optionalNonNegativeInt(body, 'inventory');
    if (priceCents === undefined && inventory === undefined) {
      throw new AppError('VALIDATION_ERROR', 'Provide priceCents and/or inventory', { field: null });
    }
    res.json(updateProduct(db, req.params.productId, { priceCents, inventory }));
  });

  router.get('/orders', (_req, res) => {
    res.json({ orders: listOrders(db) });
  });

  return router;
}
