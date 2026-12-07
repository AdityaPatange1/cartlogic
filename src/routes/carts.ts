/**
 * Cart and checkout routes, mounted at `/carts`. Handlers validate, call a service, respond.
 */
import { Router } from "express";
import type { DataStore } from "../db/store.ts";
import {
  addItem,
  createCart,
  getCart,
  removeItem,
  updateItem,
} from "../services/carts.ts";
import { checkout } from "../services/checkout.ts";
import {
  AddItemRequest,
  CheckoutRequest,
  EmptyBody,
  UpdateItemRequest,
} from "../api/requests.ts";
import { parseBody } from "../validation.ts";

/**
 * Build the carts router.
 *
 * @param store - Data store.
 * @returns The router.
 */
export function cartRoutes(store: DataStore): Router {
  const router = Router();

  /** `POST /carts`: create an empty cart. 201 with the cart. The body is optional and must be empty. */
  router.post("/", (req, res) => {
    parseBody(EmptyBody, req.body, { optional: true });
    res.status(201).json(createCart(store));
  });

  /** `GET /carts/:cartId`: view the cart with live prices. 200, or 404 `CART_NOT_FOUND`. */
  router.get("/:cartId", (req, res) => {
    res.json(getCart(store, req.params.cartId));
  });

  /** `POST /carts/:cartId/items`: add a product not yet in the cart. 201 with the updated cart. */
  router.post("/:cartId/items", (req, res) => {
    const { productId, quantity } = parseBody(AddItemRequest, req.body);
    res
      .status(201)
      .json(addItem(store, req.params.cartId, productId, quantity));
  });

  /** `PATCH /carts/:cartId/items/:productId`: set a line's absolute quantity. 200 with the updated cart. */
  router.patch("/:cartId/items/:productId", (req, res) => {
    const { quantity } = parseBody(UpdateItemRequest, req.body);
    res.json(
      updateItem(store, req.params.cartId, req.params.productId, quantity),
    );
  });

  /** `DELETE /carts/:cartId/items/:productId`: remove a line. 200 with the updated cart. */
  router.delete("/:cartId/items/:productId", (req, res) => {
    res.json(removeItem(store, req.params.cartId, req.params.productId));
  });

  /**
   * `POST /carts/:cartId/checkout`: 201 with a new order, or 200 with the same order on a retry.
   * Sets `Location` and `Idempotent-Replayed`.
   */
  router.post("/:cartId/checkout", (req, res) => {
    const { couponCode } = parseBody(CheckoutRequest, req.body, {
      optional: true,
    });
    const { order, replayed } = checkout(store, req.params.cartId, {
      couponCode,
    });
    res.set("Idempotent-Replayed", String(replayed));
    res
      .status(replayed ? 200 : 201)
      .location(`/orders/${order.id}`)
      .json(order);
  });

  return router;
}
