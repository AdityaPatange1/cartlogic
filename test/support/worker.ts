/**
 * Worker entry for the concurrency tests. Opens its own connection, waits at a shared barrier,
 * then runs its task. Runs as plain Node, outside Vitest.
 */
import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../../src/db/index.ts";
import { createDataStore } from "../../src/db/store.ts";
import { AppError } from "../../src/errors.ts";
import { checkout } from "../../src/services/checkout.ts";
import {
  createManualCoupon,
  generateCoupon,
} from "../../src/services/coupons.ts";

/** What a worker should do. */
export type WorkerTask =
  | { action: "open" }
  | { action: "checkout"; cartId: string; couponCode?: string }
  | { action: "generateCoupon"; nthOrder: number; discountPercent: number }
  | { action: "manualCoupon"; discountPercent: number; code: string };

/** What a worker reports: the value, or the error code it hit. */
export type WorkerResult =
  { ok: true; value: unknown } | { ok: false; code: string };

const { dbPath, task, barrier } = workerData as {
  dbPath: string;
  task: WorkerTask;
  barrier: SharedArrayBuffer;
};
const flags = new Int32Array(barrier); // [0] = workers ready, [1] = go

Atomics.add(flags, 0, 1);
Atomics.wait(flags, 1, 0); // block until the main thread flips "go"

let result: WorkerResult;
try {
  const db = openDatabase(dbPath);
  const store = createDataStore(db);
  try {
    switch (task.action) {
      case "open":
        result = { ok: true, value: null };
        break;
      case "checkout": {
        const { order, replayed } = checkout(store, task.cartId, {
          couponCode: task.couponCode,
        });
        result = { ok: true, value: { orderId: order.id, replayed } };
        break;
      }
      case "generateCoupon":
        result = { ok: true, value: generateCoupon(store, task).code };
        break;
      case "manualCoupon":
        result = { ok: true, value: createManualCoupon(store, task).code };
        break;
    }
  } finally {
    db.close();
  }
} catch (err) {
  result = {
    ok: false,
    code:
      err instanceof AppError
        ? err.code
        : `UNEXPECTED: ${(err as Error).message}`,
  };
}
parentPort?.postMessage(result);
