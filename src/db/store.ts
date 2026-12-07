/**
 * The DataStore: the boundary between the service layer and persistence.
 *
 * Services receive a `DataStore` and never see SQL, the driver or rows. They get repositories that
 * speak domain models, and two unit-of-work methods that decide atomicity.
 */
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
 *
 * Repository calls made inside `write`/`read` join that transaction. Calls made outside run as
 * their own single-statement transactions.
 */
export interface DataStore {
  /** Catalogue access, including the race-safe conditional stock decrement. */
  readonly products: ProductRepository;
  /** Carts and their lines (joined with live product data). */
  readonly carts: CartRepository;
  /** Placed orders with their line snapshots, plus order numbering and counting. */
  readonly orders: OrderRepository;
  /** Coupons, including the race-safe conditional claim. */
  readonly coupons: CouponRepository;
  /** Read-only aggregates for the admin sales report. */
  readonly reports: ReportRepository;

  /**
   * Run `fn` as one atomic unit of work that holds the write lock from the start
   * (`BEGIN IMMEDIATE`). Checks made inside `fn` therefore can't be invalidated by another writer
   * before commit. Throwing inside `fn` rolls everything back.
   *
   * @param fn - The unit of work. Synchronous, and should use only this store's repositories.
   * @returns What `fn` returns, after commit.
   * @throws DatabaseBusyError When the write lock can't be acquired in time. Nothing was applied.
   */
  write<T>(fn: () => T): T;

  /**
   * Run `fn` against one consistent read snapshot (used by the report).
   *
   * @param fn - Read-only work. Synchronous.
   * @returns What `fn` returns.
   */
  read<T>(fn: () => T): T;

  /**
   * Verify the database is reachable by running a trivial query (used by `GET /health`).
   *
   * @throws Error When the database can't be queried.
   */
  ping(): void;
}

/**
 * Build the DataStore for an open connection. All repository statements are prepared once, here,
 * so the connection must already be migrated ({@link openDatabase} does this).
 *
 * @param db - An open, migrated SQLite connection. The caller keeps ownership and closes it.
 * @returns A DataStore backed by `db`.
 */
export function createDataStore(db: DB): DataStore {
  const ping = db.prepare('SELECT 1');
  return {
    products: productRepository(db),
    carts: cartRepository(db),
    orders: orderRepository(db),
    coupons: couponRepository(db),
    reports: reportRepository(db),
    /**
     * See {@link DataStore.write}.
     *
     * @param fn - The unit of work.
     * @returns What `fn` returns.
     */
    write: (fn) => writeTransaction(db, fn),
    /**
     * See {@link DataStore.read}.
     *
     * @param fn - Read-only work.
     * @returns What `fn` returns.
     */
    read: (fn) => readTransaction(db, fn),
    /** See {@link DataStore.ping}. */
    ping: () => {
      ping.get();
    },
  };
}
