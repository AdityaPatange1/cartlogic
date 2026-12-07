/**
 * Domain records returned by the data-access layer. They are camelCase, typed, and independent of
 * column names, so callers never see SQL rows.
 */

export interface ProductRecord {
  id: string;
  name: string;
  priceCents: number;
  inventory: number;
}

export type CartStatus = 'open' | 'checked_out';

export interface CartRecord {
  id: string;
  status: CartStatus;
  createdAt: string;
  updatedAt: string;
}

/** A cart line joined with the product's *current* name, price and stock. */
export interface CartLineRecord {
  productId: string;
  name: string;
  priceCents: number;
  inventory: number;
  quantity: number;
}

export interface OrderItemRecord {
  productId: string;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface OrderRecord {
  id: string;
  orderNumber: number;
  cartId: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  discountPercent: number | null;
  createdAt: string;
  items: OrderItemRecord[];
}

export interface CouponRecord {
  code: string;
  milestone: number;
  discountPercent: number;
  createdAt: string;
  redeemedOrderId: string | null;
  redeemedAt: string | null;
}

export interface ProductSalesRecord {
  productId: string;
  name: string;
  quantitySold: number;
  grossRevenueCents: number;
}

export interface OrderTotalsRecord {
  orderCount: number;
  grossCents: number;
  discountCents: number;
  netCents: number;
}

export interface CouponCountsRecord {
  generated: number;
  available: number;
  redeemed: number;
}
