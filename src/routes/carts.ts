import { Router } from 'express';
import type { DB } from '../db/index.ts';
import { addItem, createCart, getCart, removeItem, updateItem } from '../services/carts.ts';
import { checkout } from '../services/checkout.ts';
import { optionalString, parseBody, requireQuantity, requireString } from '../validation.ts';

export function cartRoutes(db: DB): Router {
  const router = Router();

  router.post('/', (req, res) => {
    parseBody(req.body, [], { optional: true });
    res.status(201).json(createCart(db));
  });

  router.get('/:cartId', (req, res) => {
    res.json(getCart(db, req.params.cartId));
  });

  router.post('/:cartId/items', (req, res) => {
    const body = parseBody(req.body, ['productId', 'quantity']);
    const productId = requireString(body, 'productId');
    const quantity = requireQuantity(body);
    res.status(201).json(addItem(db, req.params.cartId, productId, quantity));
  });

  router.patch('/:cartId/items/:productId', (req, res) => {
    const body = parseBody(req.body, ['quantity']);
    res.json(updateItem(db, req.params.cartId, req.params.productId, requireQuantity(body)));
  });

  router.delete('/:cartId/items/:productId', (req, res) => {
    res.json(removeItem(db, req.params.cartId, req.params.productId));
  });

  /**
   * 201 + order when this request placed the order.
   * 200 + the same order (Idempotent-Replayed: true) when the cart was already checked out by an
   * earlier, equivalent request: safe to retry after a timeout.
   */
  router.post('/:cartId/checkout', (req, res) => {
    const body = parseBody(req.body, ['couponCode'], { optional: true });
    const { order, replayed } = checkout(db, req.params.cartId, { couponCode: optionalString(body, 'couponCode') });
    res.set('Idempotent-Replayed', String(replayed));
    res.status(replayed ? 200 : 201).location(`/orders/${order.id}`).json(order);
  });

  return router;
}
