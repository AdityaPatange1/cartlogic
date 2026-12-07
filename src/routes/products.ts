import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { getProduct, listProducts } from '../services/products.ts';

export function productRoutes(store: DataStore): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ products: listProducts(store) });
  });

  router.get('/:productId', (req, res) => {
    res.json(getProduct(store, req.params.productId));
  });

  return router;
}
