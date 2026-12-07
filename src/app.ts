import express, { type ErrorRequestHandler, type Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { validateResponses } from './api/contract.ts';
import { openApiDocument } from './api/openapi.ts';
import type { Config } from './config.ts';
import { DatabaseBusyError } from './db/errors.ts';
import type { DB } from './db/index.ts';
import { createDataStore } from './db/store.ts';
import { AppError } from './errors.ts';
import { adminRoutes } from './routes/admin.ts';
import { cartRoutes } from './routes/carts.ts';
import { orderRoutes } from './routes/orders.ts';
import { productRoutes } from './routes/products.ts';

export interface AppDeps {
  db: DB;
  config: Config;
  /** Check every JSON response against the OpenAPI contract (enabled in tests). */
  validateResponses?: boolean;
}

interface HttpError extends Error {
  status?: number;
  type?: string;
}

export function createApp({ db, config, validateResponses: checkContract = false }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (checkContract) app.use(validateResponses());
  const store = createDataStore(db);
  app.use(express.json({ limit: '100kb' }));

  app.get('/', (_req, res) => {
    res.json({ message: 'Hello, World!' });
  });

  app.get('/health', (_req, res) => {
    store.ping();
    res.json({ status: 'ok', database: 'ok' });
  });

  const spec = openApiDocument();
  app.get('/openapi.json', (_req, res) => {
    res.json(spec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'cartlogic API' }));

  app.use('/products', productRoutes(store));
  app.use('/carts', cartRoutes(store));
  app.use('/orders', orderRoutes(store));
  app.use('/admin', adminRoutes(store, config));

  app.use((req, _res, next) => {
    next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
  });

  const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    let appError: AppError;
    if (err instanceof AppError) {
      appError = err;
    } else if (err instanceof DatabaseBusyError) {
      appError = new AppError('SERVICE_BUSY', 'The store is busy, please retry the request', { retryable: true });
    } else if ((err as HttpError).type === 'entity.parse.failed') {
      appError = new AppError('INVALID_JSON', 'Request body is not valid JSON');
    } else if ((err as HttpError).status === 413) {
      appError = new AppError('VALIDATION_ERROR', 'Request body is too large', { field: null });
    } else {
      console.error(err);
      appError = new AppError('INTERNAL_ERROR', 'Internal server error');
    }

    if (appError.code === 'SERVICE_BUSY') res.set('Retry-After', '1');
    res.status(appError.status).json({
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details ? { details: appError.details } : {}),
      },
    });
  };
  app.use(errorHandler);

  return app;
}
