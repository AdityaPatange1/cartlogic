/**
 * HTTP routes for placed orders, mounted at `/orders`.
 */
import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { getOrder } from '../services/orders.ts';

/**
 * Build the orders router. Orders are created only by checkout (see the cart routes), so this
 * router is read-only.
 *
 * @param store - Data store passed to the order service.
 * @returns An Express router to mount at `/orders`.
 */
export function orderRoutes(store: DataStore): Router {
  const router = Router();

  /** `GET /orders/:orderId`: the order snapshot. 200, or 404 `ORDER_NOT_FOUND`. */
  router.get('/:orderId', (req, res) => {
    res.json(getOrder(store, req.params.orderId));
  });

  return router;
}
