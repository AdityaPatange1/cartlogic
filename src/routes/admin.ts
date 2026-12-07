import { Router } from 'express';
import type { Config } from '../config.ts';
import type { DataStore } from '../db/store.ts';
import { EmptyBody, UpdateProductRequest } from '../api/requests.ts';
import { generateCoupon, listCoupons } from '../services/coupons.ts';
import { listOrders } from '../services/orders.ts';
import { updateProduct } from '../services/products.ts';
import { salesReport } from '../services/reports.ts';
import { parseBody } from '../validation.ts';

/**
 * Administrative operations. Everything under /admin is treated as privileged. Authentication is
 * out of scope for this exercise; in production this router would sit behind an auth middleware.
 */
export function adminRoutes(store: DataStore, config: Config): Router {
  const router = Router();

  router.patch('/products/:productId', (req, res) => {
    const update = parseBody(UpdateProductRequest, req.body);
    res.json(updateProduct(store, req.params.productId, update));
  });

  /** Generate the coupon for the latest reached, unrewarded milestone. 201 or 409. */
  router.post('/coupons', (req, res) => {
    parseBody(EmptyBody, req.body, { optional: true });
    res.status(201).json(generateCoupon(store, config.coupon));
  });

  router.get('/coupons', (_req, res) => {
    res.json({ coupons: listCoupons(store) });
  });

  router.get('/orders', (_req, res) => {
    res.json({ orders: listOrders(store) });
  });

  /** Read-only sales, discount and coupon summary. */
  router.get('/report', (_req, res) => {
    res.json(salesReport(store, config.coupon));
  });

  return router;
}
