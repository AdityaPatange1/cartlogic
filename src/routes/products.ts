import { Router } from 'express';
import type { DB } from '../db/index.ts';
import { getProduct, listProducts } from '../services/products.ts';

export function productRoutes(db: DB): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ products: listProducts(db) });
  });

  router.get('/:productId', (req, res) => {
    res.json(getProduct(db, req.params.productId));
  });

  return router;
}
