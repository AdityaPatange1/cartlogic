import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { getOrder } from '../services/orders.ts';

export function orderRoutes(store: DataStore): Router {
  const router = Router();
  router.get('/:orderId', (req, res) => {
    res.json(getOrder(store, req.params.orderId));
  });
  return router;
}
