/**
 * HTTP routes for the product catalogue, mounted at `/products`.
 */
import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { getProduct, listProducts } from '../services/products.ts';

/**
 * Build the catalogue router. Handlers are thin: call the service and send its result. Errors
 * propagate to the app's error handler.
 *
 * @param store - Data store passed to the product service.
 * @returns An Express router to mount at `/products`.
 */
export function productRoutes(store: DataStore): Router {
  const router = Router();

  /** `GET /products`: list the catalogue. 200 `{ products }`. */
  router.get('/', (_req, res) => {
    res.json({ products: listProducts(store) });
  });

  /** `GET /products/:productId`: one product. 200, or 404 `PRODUCT_NOT_FOUND`. */
  router.get('/:productId', (req, res) => {
    res.json(getProduct(store, req.params.productId));
  });

  return router;
}
