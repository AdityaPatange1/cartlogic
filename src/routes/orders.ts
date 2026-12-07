/**
 * Routes mounted at `/orders`.
 */
import { Router } from "express";
import type { DataStore } from "../db/store.ts";
import { getOrder } from "../services/orders.ts";

/**
 * Build the router.
 *
 * @param store - Data store.
 * @returns The router.
 */
export function orderRoutes(store: DataStore): Router {
  const router = Router();

  /** `GET /orders/:orderId`: the order snapshot. 200, or 404 `ORDER_NOT_FOUND`. */
  router.get("/:orderId", (req, res) => {
    res.json(getOrder(store, req.params.orderId));
  });

  return router;
}
