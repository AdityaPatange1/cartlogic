/**
 * Process entrypoint: load the configuration, open and migrate the database, start the HTTP server,
 * and shut down gracefully on SIGINT/SIGTERM. Run with `npm run dev` (hot reload) or `npm start`.
 */
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/index.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const app = createApp({ db, config });

const server = app.listen(config.port, () => {
  console.log(`cartlogic listening on http://localhost:${config.port}`);
});

/**
 * Stop accepting connections, let in-flight requests finish, then close the database and exit.
 * Closing the database cleanly checkpoints the WAL.
 *
 * @param signal - The signal that triggered the shutdown (logged).
 */
function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
