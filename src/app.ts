/**
 * The Express application factory: wires middleware, documentation, routers and the error handler
 * around a database connection. It has no side effects (no `listen`, no global state), so tests can
 * build any number of isolated apps.
 */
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

/** Everything the app needs from its environment. */
export interface AppDeps {
  /** Open, migrated database connection. The caller owns it and closes it. */
  db: DB;
  /** Application configuration (port is ignored here; coupon settings are used). */
  config: Config;
  /** Check every JSON response against the OpenAPI contract (enabled in tests). */
  validateResponses?: boolean;
}

/** Shape of errors raised by Express and body-parser before routing (bad JSON, oversized body). */
interface HttpError extends Error {
  /** HTTP status suggested by the middleware, e.g. 413 for an oversized body. */
  status?: number;
  /** body-parser error type, e.g. `entity.parse.failed` for malformed JSON. */
  type?: string;
}

/**
 * Build the HTTP application.
 *
 * Request pipeline, in order:
 * 1. Optional contract checking of every JSON response (tests only).
 * 2. A JSON body parser (100 kB limit).
 * 3. Meta routes: `/`, `/health`, `/openapi.json`, and Swagger UI at `/docs`.
 * 4. Domain routers: `/products`, `/carts`, `/orders`, `/admin`.
 * 5. A `NOT_FOUND` fallback for unknown routes.
 * 6. The error handler, which renders every failure in the standard error envelope.
 *
 * @example
 * const app = createApp({ db: openDatabase(':memory:'), config, validateResponses: true });
 *
 * @param deps - The app's dependencies.
 * @param deps.db - Open, migrated database connection.
 * @param deps.config - Application configuration.
 * @param deps.validateResponses - Check every JSON response against the OpenAPI contract (tests).
 * @returns The configured Express app. Call `listen` on it, or pass it to Supertest.
 */
export function createApp({ db, config, validateResponses: checkContract = false }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (checkContract) app.use(validateResponses());
  const store = createDataStore(db);
  app.use(express.json({ limit: '100kb' }));

  /** `GET /`: hello world. */
  app.get('/', (_req, res) => {
    res.json({ message: 'Hello, World!' });
  });

  /** `GET /health`: liveness, including a database round trip. */
  app.get('/health', (_req, res) => {
    store.ping();
    res.json({ status: 'ok', database: 'ok' });
  });

  /** The OpenAPI document, served as JSON and through Swagger UI. */
  const spec = openApiDocument();
  app.get('/openapi.json', (_req, res) => {
    res.json(spec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'cartlogic API' }));

  app.use('/products', productRoutes(store));
  app.use('/carts', cartRoutes(store));
  app.use('/orders', orderRoutes(store));
  app.use('/admin', adminRoutes(store, config));

  /** Fallback: any unmatched route is `404 NOT_FOUND` in the standard envelope. */
  app.use((req, _res, next) => {
    next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
  });

  /**
   * Render any error as `{ error: { code, message, details? } }` with the code's status:
   * - `AppError` is rendered as is.
   * - `DatabaseBusyError` becomes `503 SERVICE_BUSY` with `Retry-After: 1`.
   * - Malformed JSON becomes `400 INVALID_JSON`, and an oversized body `400 VALIDATION_ERROR`.
   * - Anything else is logged and becomes `500 INTERNAL_ERROR`, without leaking internals.
   *
   * @param err - Whatever was thrown or passed to `next`.
   * @param _req - The request (unused).
   * @param res - The response to write.
   * @param _next - Required for Express to recognise an error handler (unused).
   */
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
