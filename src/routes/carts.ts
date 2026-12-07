/**
 * HTTP routes for carts, their lines, and checkout, mounted at `/carts`.
 *
 * Each handler validates the body against its Zod schema (`parseBody`), calls the cart or checkout
 * service, and sends the result with the documented status. Service errors (`AppError`,
 * `DatabaseBusyError`) propagate to the app's error handler.
 */
import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { addItem, createCart, getCart, removeItem, updateItem } from '../services/carts.ts';
import { checkout } from '../services/checkout.ts';
import { AddItemRequest, CheckoutRequest, EmptyBody, UpdateItemRequest } from '../api/requests.ts';
import { parseBody } from '../validation.ts';

/**
 * Build the carts router.
 *
 * @param store - Data store passed to the cart and checkout services.
 * @returns An Express router to mount at `/carts`.
 */
export function cartRoutes(store: DataStore): Router {
  const router = Router();

  /** `POST /carts`: create an empty cart. 201 with the cart. The body is optional and must be empty. */
  router.post('/', (req, res) => {
    parseBody(EmptyBody, req.body, { optional: true });
    res.status(201).json(createCart(store));
  });

  /** `GET /carts/:cartId`: view the cart with live prices. 200, or 404 `CART_NOT_FOUND`. */
  router.get('/:cartId', (req, res) => {
    res.json(getCart(store, req.params.cartId));
  });

  /** `POST /carts/:cartId/items`: add a product not yet in the cart. 201 with the updated cart. */
  router.post('/:cartId/items', (req, res) => {
    const { productId, quantity } = parseBody(AddItemRequest, req.body);
    res.status(201).json(addItem(store, req.params.cartId, productId, quantity));
  });

  /** `PATCH /carts/:cartId/items/:productId`: set a line's absolute quantity. 200 with the updated cart. */
  router.patch('/:cartId/items/:productId', (req, res) => {
    const { quantity } = parseBody(UpdateItemRequest, req.body);
    res.json(updateItem(store, req.params.cartId, req.params.productId, quantity));
  });

  /** `DELETE /carts/:cartId/items/:productId`: remove a line. 200 with the updated cart. */
  router.delete('/:cartId/items/:productId', (req, res) => {
    res.json(removeItem(store, req.params.cartId, req.params.productId));
  });

  /**
   * `POST /carts/:cartId/checkout`: place the order, optionally with `{ couponCode }`.
   *
   * - 201 with the order when this request placed it.
   * - 200 with the same order when the cart was already checked out by an equivalent earlier
   *   request, so a retry after a timeout is safe.
   *
   * Both set `Location: /orders/{id}` and `Idempotent-Replayed: true|false`.
   */
  router.post('/:cartId/checkout', (req, res) => {
    const { couponCode } = parseBody(CheckoutRequest, req.body, { optional: true });
    const { order, replayed } = checkout(store, req.params.cartId, { couponCode });
    res.set('Idempotent-Replayed', String(replayed));
    res.status(replayed ? 200 : 201).location(`/orders/${order.id}`).json(order);
  });

  return router;
}
