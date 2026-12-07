/**
 * Runs tasks in worker threads, each with its own database connection, to mimic separate app
 * instances racing on one database file.
 */
import { Worker } from "node:worker_threads";
import type { WorkerResult, WorkerTask } from "./worker.ts";

/** The worker script. */
const WORKER_URL = new URL("./worker.ts", import.meta.url);

/**
 * Run each task in its own worker and release them all at once.
 *
 * @param dbPath - Shared, already-migrated database file.
 * @param tasks - One task per worker.
 * @returns Each worker's result, in task order.
 * @throws Error If a worker crashes (business errors come back as results).
 */
export async function runInParallel(
  dbPath: string,
  tasks: WorkerTask[],
): Promise<WorkerResult[]> {
  const barrier = new SharedArrayBuffer(8);
  const flags = new Int32Array(barrier);

  const results = tasks.map(
    (task) =>
      new Promise<WorkerResult>((resolve, reject) => {
        const worker = new Worker(WORKER_URL, {
          workerData: { dbPath, task, barrier },
        });
        worker.once("message", resolve);
        worker.once("error", reject);
        worker.once("exit", (code) => {
          if (code !== 0) reject(new Error(`worker exited with code ${code}`));
        });
      }),
  );

  // Wait until every worker is parked at the barrier, then release them together.
  while (Atomics.load(flags, 0) < tasks.length)
    await new Promise((r) => setTimeout(r, 5));
  Atomics.store(flags, 1, 1);
  Atomics.notify(flags, 1);

  return Promise.all(results);
}
