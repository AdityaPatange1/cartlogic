import express from 'express';

export function createApp({ db }) {
  const app = express();
  app.use(express.json());

  app.get('/', (req, res) => {
    res.json({ message: 'Hello, World!' });
  });

  app.get('/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: 'ok' });
  });

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` } });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    const code = status === 400 && err.type === 'entity.parse.failed' ? 'INVALID_JSON' : status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
    if (status >= 500) console.error(err);
    res.status(status).json({ error: { code, message: status >= 500 ? 'Internal server error' : err.message } });
  });

  return app;
}
