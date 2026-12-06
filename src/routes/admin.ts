import { Router } from 'express';
import type { Config } from '../config.ts';
import type { DB } from '../db/index.ts';
import { AppError } from '../errors.ts';
import { generateCoupon, listCoupons } from '../services/coupons.ts';
import { listOrders } from '../services/orders.ts';
import { updateProduct } from '../services/products.ts';
import { salesReport } from '../services/reports.ts';
import { optionalNonNegativeInt, parseBody } from '../validation.ts';

/**
 * Administrative operations. Everything under /admin is treated as privileged. Authentication is
 * out of scope for this exercise; in production this router would sit behind an auth middleware.
 */
export function adminRoutes(db: DB, config: Config): Router {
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

  /** Generate the coupon for the latest reached, unrewarded milestone. 201 or 409. */
  router.post('/coupons', (req, res) => {
    parseBody(req.body, [], { optional: true });
    res.status(201).json(generateCoupon(db, config.coupon));
  });

  router.get('/coupons', (_req, res) => {
    res.json({ coupons: listCoupons(db) });
  });

  router.get('/orders', (_req, res) => {
    res.json({ orders: listOrders(db) });
  });

  /** Read-only sales, discount and coupon summary. */
  router.get('/report', (_req, res) => {
    res.json(salesReport(db, config.coupon));
  });

  return router;
}
