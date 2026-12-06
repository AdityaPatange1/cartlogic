import { Router } from 'express';
import type { DB } from '../db/index.ts';
import { getOrder } from '../services/orders.ts';

export function orderRoutes(db: DB): Router {
  const router = Router();
  router.get('/:orderId', (req, res) => {
    res.json(getOrder(db, req.params.orderId));
  });
  return router;
}
