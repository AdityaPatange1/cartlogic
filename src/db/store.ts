/**
 * The DataStore: everything services know about persistence. Repositories that speak domain
 * models, plus `write`/`read` to decide what's atomic. No SQL or driver types get past here.
 */
import type { DB } from "./index.ts";
import { cartRepository, type CartRepository } from "./repositories/carts.ts";
import {
  couponRepository,
  type CouponRepository,
} from "./repositories/coupons.ts";
import {
  orderRepository,
  type OrderRepository,
} from "./repositories/orders.ts";
import {
  productRepository,
  type ProductRepository,
} from "./repositories/products.ts";
import {
  reportRepository,
  type ReportRepository,
} from "./repositories/reports.ts";
import { readTransaction, writeTransaction } from "./tx.ts";

/**
 * Persistence as seen by services. Repository calls inside `write`/`read` join that transaction.
 */
export interface DataStore {
  /** Products, including the safe stock decrement. */
  readonly products: ProductRepository;
  /** Carts and their lines. */
  readonly carts: CartRepository;
  /** Orders with their line snapshots. */
  readonly orders: OrderRepository;
  /** Coupons, including the safe one-time claim. */
  readonly coupons: CouponRepository;
  /** Read-only report aggregates. */
  readonly reports: ReportRepository;

  /**
   * Run `fn` atomically while holding the write lock. Any throw rolls it all back.
   *
   * @param fn - Synchronous work using this store's repositories.
   * @returns What `fn` returns.
   * @throws DatabaseBusyError If the lock isn't free in time (nothing applied).
   */
  write<T>(fn: () => T): T;

  /**
   * Run `fn` against one consistent snapshot.
   *
   * @param fn - Synchronous, read-only work.
   * @returns What `fn` returns.
   */
  read<T>(fn: () => T): T;

  /**
   * Check the database answers (used by `/health`).
   *
   * @throws Error If it doesn't.
   */
  ping(): void;
}

/**
 * Build a DataStore on an open, migrated connection. Statements are prepared once, here.
 *
 * @param db - The connection (the caller closes it).
 * @returns The store.
 */
export function createDataStore(db: DB): DataStore {
  const ping = db.prepare("SELECT 1");
  return {
    products: productRepository(db),
    carts: cartRepository(db),
    orders: orderRepository(db),
    coupons: couponRepository(db),
    reports: reportRepository(db),
    /**
     * See {@link DataStore.write}.
     *
     * @param fn - The work.
     * @returns What `fn` returns.
     */
    write: (fn) => writeTransaction(db, fn),
    /**
     * See {@link DataStore.read}.
     *
     * @param fn - The work.
     * @returns What `fn` returns.
     */
    read: (fn) => readTransaction(db, fn),
    /** See {@link DataStore.ping}. */
    ping: () => {
      ping.get();
    },
  };
}
