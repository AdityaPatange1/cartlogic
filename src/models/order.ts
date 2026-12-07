import type { OrderItem } from './order-item.ts';

/**
 * A placed order, created once by checking out a cart and never changed afterwards.
 *
 * Money, all in integer cents:
 * - `subtotal` = sum of the line totals
 * - `discount` = subtotal × coupon %, rounded half-up and capped at the subtotal (0 without a coupon)
 * - `total` = subtotal − discount, so it's never negative
 *
 * The database enforces one order per cart, one order per coupon, and the total arithmetic.
 * Table: `orders`, with lines in `order_items`.
 */
export interface Order {
  /** Random UUID. */
  id: string;
  /** 1, 2, 3… in order of placement. */
  orderNumber: number;
  /** The cart it came from. */
  cartId: string;
  /** Sum of line totals before discount. */
  subtotalCents: number;
  /** Coupon discount; 0 without a coupon. */
  discountCents: number;
  /** Amount charged: subtotal − discount. */
  totalCents: number;
  /** Coupon used, or null. */
  couponCode: string | null;
  /** Coupon % applied, or null. */
  discountPercent: number | null;
  /** When it was placed (ISO-8601). */
  createdAt: string;
  /** What was bought, frozen at checkout. */
  items: OrderItem[];
}
