/**
 * Admin routes, mounted at `/admin`. No auth in this exercise; it would go on this router.
 */
import { Router } from "express";
import type { Config } from "../config.ts";
import type { DataStore } from "../db/store.ts";
import {
  CreateManualCouponRequest,
  EmptyBody,
  UpdateProductRequest,
} from "../api/requests.ts";
import {
  createManualCoupon,
  generateCoupon,
  listCoupons,
} from "../services/coupons.ts";
import { listOrders } from "../services/orders.ts";
import { updateProduct } from "../services/products.ts";
import { salesReport } from "../services/reports.ts";
import { parseBody } from "../validation.ts";

/**
 * Build the admin router.
 *
 * @param store - Data store.
 * @param config - Configuration (coupon settings).
 * @returns The router.
 */
export function adminRoutes(store: DataStore, config: Config): Router {
  const router = Router();

  /** `PATCH /admin/products/:productId`: change price and/or absolute inventory. 200 with the product. */
  router.patch("/products/:productId", (req, res) => {
    const update = parseBody(UpdateProductRequest, req.body);
    res.json(updateProduct(store, req.params.productId, update));
  });

  /** `POST /admin/coupons`: generate the coupon for the latest reached, unrewarded milestone. 201, or 409. */
  router.post("/coupons", (req, res) => {
    parseBody(EmptyBody, req.body, { optional: true });
    res.status(201).json(generateCoupon(store, config.coupon));
  });

  /** `POST /admin/coupons/manual`: issue a coupon with any percent and an optional custom code. 201, or 409. */
  router.post("/coupons/manual", (req, res) => {
    const request = parseBody(CreateManualCouponRequest, req.body);
    res.status(201).json(createManualCoupon(store, request));
  });

  /** `GET /admin/coupons`: list coupons and their status. 200 `{ coupons }`. */
  router.get("/coupons", (_req, res) => {
    res.json({ coupons: listCoupons(store) });
  });

  /** `GET /admin/orders`: list every placed order. 200 `{ orders }`. */
  router.get("/orders", (_req, res) => {
    res.json({ orders: listOrders(store) });
  });

  /** `GET /admin/report`: read-only sales, discount and coupon summary. 200. */
  router.get("/report", (_req, res) => {
    res.json(salesReport(store, config.coupon));
  });

  return router;
}
