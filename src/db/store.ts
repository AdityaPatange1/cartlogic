import type { DB } from './index.ts';
import { cartRepository, type CartRepository } from './repositories/carts.ts';
import { couponRepository, type CouponRepository } from './repositories/coupons.ts';
import { orderRepository, type OrderRepository } from './repositories/orders.ts';
import { productRepository, type ProductRepository } from './repositories/products.ts';
import { reportRepository, type ReportRepository } from './repositories/reports.ts';
import { readTransaction, writeTransaction } from './tx.ts';

/**
 * The service layer's only view of persistence: repositories for each aggregate, plus transaction
 * boundaries. Services decide *what* must be atomic, by wrapping a unit of work in `write` or
 * `read`. Repositories decide *how* it is stored. No SQL or driver type crosses this boundary.
 */
export interface DataStore {
  readonly products: ProductRepository;
  readonly carts: CartRepository;
  readonly orders: OrderRepository;
  readonly coupons: CouponRepository;
  readonly reports: ReportRepository;
  /**
   * Run `fn` as one atomic unit of work holding the write lock from the start (BEGIN IMMEDIATE).
   * Throwing inside `fn` rolls everything back. Throws DatabaseBusyError if the lock times out.
   */
  write<T>(fn: () => T): T;
  /** Run `fn` against one consistent read snapshot. */
  read<T>(fn: () => T): T;
  /** Verify the database is reachable (health checks). */
  ping(): void;
}

export function createDataStore(db: DB): DataStore {
  const ping = db.prepare('SELECT 1');
  return {
    products: productRepository(db),
    carts: cartRepository(db),
    orders: orderRepository(db),
    coupons: couponRepository(db),
    reports: reportRepository(db),
    write: (fn) => writeTransaction(db, fn),
    read: (fn) => readTransaction(db, fn),
    ping: () => {
      ping.get();
    },
  };
}
