/**
 * Entrypoint: load config, open the database, start listening, shut down cleanly.
 */
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db/index.ts";

const config = loadConfig();
const db = openDatabase(config.databasePath);
const app = createApp({ db, config });

const server = app.listen(config.port, () => {
  console.log(`cartlogic listening on http://localhost:${config.port}`);
});

/**
 * Stop taking requests, finish in-flight ones, close the database, exit.
 *
 * @param signal - The signal received.
 */
function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
