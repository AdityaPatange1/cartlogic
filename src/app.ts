import express, { type ErrorRequestHandler, type Express } from 'express';
import type { Config } from './config.ts';
import type { DB } from './db/index.ts';

export interface AppDeps {
  db: DB;
  config?: Config;
}

interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

export function createApp({ db }: AppDeps): Express {
  const app = express();
  app.use(express.json());

  app.get('/', (_req, res) => {
    res.json({ message: 'Hello, World!' });
  });

  app.get('/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: 'ok' });
  });

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` } });
  });

  const errorHandler: ErrorRequestHandler = (err: HttpError, _req, res, _next) => {
    const status = err.status ?? err.statusCode ?? 500;
    const code =
      status === 400 && err.type === 'entity.parse.failed' ? 'INVALID_JSON' : status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
    if (status >= 500) console.error(err);
    res.status(status).json({ error: { code, message: status >= 500 ? 'Internal server error' : err.message } });
  };
  app.use(errorHandler);

  return app;
}
