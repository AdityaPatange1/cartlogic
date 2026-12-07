import { Router } from 'express';
import type { DataStore } from '../db/store.ts';
import { addItem, createCart, getCart, removeItem, updateItem } from '../services/carts.ts';
import { checkout } from '../services/checkout.ts';
import { AddItemRequest, CheckoutRequest, EmptyBody, UpdateItemRequest } from '../api/requests.ts';
import { parseBody } from '../validation.ts';

export function cartRoutes(store: DataStore): Router {
  const router = Router();

  router.post('/', (req, res) => {
    parseBody(EmptyBody, req.body, { optional: true });
    res.status(201).json(createCart(store));
  });

  router.get('/:cartId', (req, res) => {
    res.json(getCart(store, req.params.cartId));
  });

  router.post('/:cartId/items', (req, res) => {
    const { productId, quantity } = parseBody(AddItemRequest, req.body);
    res.status(201).json(addItem(store, req.params.cartId, productId, quantity));
  });

  router.patch('/:cartId/items/:productId', (req, res) => {
    const { quantity } = parseBody(UpdateItemRequest, req.body);
    res.json(updateItem(store, req.params.cartId, req.params.productId, quantity));
  });

  router.delete('/:cartId/items/:productId', (req, res) => {
    res.json(removeItem(store, req.params.cartId, req.params.productId));
  });

  /**
   * 201 + order when this request placed the order.
   * 200 + the same order (Idempotent-Replayed: true) when the cart was already checked out by an
   * earlier, equivalent request: safe to retry after a timeout.
   */
  router.post('/:cartId/checkout', (req, res) => {
    const { couponCode } = parseBody(CheckoutRequest, req.body, { optional: true });
    const { order, replayed } = checkout(store, req.params.cartId, { couponCode });
    res.set('Idempotent-Replayed', String(replayed));
    res.status(replayed ? 200 : 201).location(`/orders/${order.id}`).json(order);
  });

  return router;
}
