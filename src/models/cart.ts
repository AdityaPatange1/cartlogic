/**
 * Where a cart is in its one-way life: `open` → `checked_out`.
 * A checked-out cart can't change; checking it out again replays its order.
 */
export type CartStatus = "open" | "checked_out";

/**
 * A customer's cart. It stores no prices: views and checkout price it live.
 *
 * Checkout creates its order and closes it in the same transaction, so a cart produces at most
 * one order (also enforced by `UNIQUE (orders.cart_id)`). That makes the cart id the natural
 * retry key for checkout. Carts don't reserve stock.
 *
 * Table: `carts`; its lines live in `cart_items`.
 */
export interface Cart {
  /** Random UUID, so it can't be guessed. */
  id: string;
  /** `open` or `checked_out`. */
  status: CartStatus;
  /** When it was created (ISO-8601). */
  createdAt: string;
  /** When it last changed (ISO-8601). */
  updatedAt: string;
}
