# cartlogic

A reliable checkout and rewards service for an ecommerce store, built with **TypeScript**,
**Node.js 26 LTS**, **Express 5** and **SQLite**.

Customers create carts, add products and check out. After every *n*th successfully placed order, a
discount coupon worth *x*% off becomes available. The service is built to stay correct when
requests are **retried**, run **concurrently**, or **compete** for the same inventory or coupon.

> **Status:** project scaffold. The Express server, SQLite persistence layer, migration runner and
> test harness are in place. The domain features (products, carts, checkout, coupons, reporting) are
> being built next. See the [Roadmap](#roadmap).

The full brief is in [`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md). Design rationale will be
recorded in `DECISIONS.md`.

---

## Contents

- [Tech stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [TypeScript setup](#typescript-setup)
- [Database and migrations](#database-and-migrations)
- [Testing](#testing)
- [API](#api)
- [Error format](#error-format)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Tech stack

| Concern         | Choice                                   | Why |
| --------------- | ---------------------------------------- | --- |
| Language        | TypeScript 7 (strict, ES modules)        | Type safety for domain logic. `erasableSyntaxOnly` keeps sources runnable by Node directly |
| Runtime         | Node.js 26 LTS ("Lithium")              | Active LTS. Built-in type stripping, `--watch` and `--env-file` remove the need for ts-node/tsx/nodemon/dotenv |
| HTTP framework  | Express 5                                | Small and well known, with native async error handling |
| Database        | SQLite via `better-sqlite3`              | Embedded with no external service. Real ACID transactions and constraints. The synchronous API keeps transaction boundaries explicit |
| Hot reload      | `node --watch src/server.ts`             | Runs the `.ts` sources directly and restarts on changes to any imported module |
| Build           | `tsc` → `dist/`                          | Production runs plain compiled JavaScript. Relative `.ts` imports are rewritten to `.js` |
| Tests           | Vitest + Supertest                       | Fast ESM-native runner. HTTP-level assertions without opening a port |

## Prerequisites

- **Node.js 26 LTS** (≥ 26.13.0). `.nvmrc` pins `lts/lithium`, so `nvm install && nvm use` selects it
- **npm 10+**
- A C/C++ toolchain, only if no prebuilt `better-sqlite3` binary exists for your platform
  (Xcode Command Line Tools on macOS, `build-essential` + `python3` on Debian/Ubuntu)

No external database, private service or credentials are needed.

## Getting started

```bash
git clone git@github.com:AdityaPatange1/cartlogic.git
cd cartlogic
nvm install && nvm use   # selects Node 26 LTS from .nvmrc
npm install
cp .env.example .env   # optional, defaults work without it
npm run dev
```

The server runs the TypeScript sources directly on <http://localhost:3000> and restarts
automatically when files under `src/` change.

To run a production build instead:

```bash
npm run build   # tsc → dist/
npm start       # node dist/server.js
```

```bash
curl http://localhost:3000/
# {"message":"Hello, World!"}

curl http://localhost:3000/health
# {"status":"ok","database":"ok"}
```

The SQLite database file is created at `./data/cartlogic.db` on first start, and pending migrations
are applied automatically. To reset all state, stop the server and delete the `data/` directory.

## Configuration

All configuration comes from environment variables. If a `.env` file exists in the project root,
Node loads it automatically (`--env-file-if-exists`).

| Variable                  | Default               | Description |
| ------------------------- | --------------------- | ----------- |
| `PORT`                    | `3000`                | HTTP port to listen on |
| `DATABASE_PATH`           | `./data/cartlogic.db` | Path to the SQLite database file. Use `:memory:` for a throwaway database |
| `COUPON_NTH_ORDER`        | `5`                   | **n**: every nth successfully placed order unlocks one coupon |
| `COUPON_DISCOUNT_PERCENT` | `10`                  | **x**: percentage discount granted by each coupon |

Numeric values must be positive integers. The process refuses to start if they are not.

## Scripts

| Command                 | Description |
| ----------------------- | ----------- |
| `npm run dev`           | Start the server from `src/*.ts` with hot reload (`node --watch`) |
| `npm run build`         | Type-check and compile `src/` to `dist/` (cleans `dist/` first) |
| `npm start`             | Start the compiled server (`dist/server.js`). Run `npm run build` first |
| `npm run typecheck`     | Type-check sources and tests without emitting |
| `npm test`              | Run the full test suite once |
| `npm run test:watch`    | Run Vitest in watch mode |
| `npm run test:coverage` | Run tests with a V8 coverage report (`coverage/`) |
| `npm run check`         | Typecheck, build and test, the full pre-push gate |

## Project structure

```
.
├── src/
│   ├── app.ts              # createApp({ db, config }): Express app factory (no side effects)
│   ├── server.ts           # Entrypoint: config → database → listen, graceful shutdown
│   ├── config.ts           # Typed environment parsing and validation
│   └── db/
│       ├── index.ts        # openDatabase(): pragmas (WAL, FKs, busy timeout) + migrations
│       └── migrate.ts      # Ordered, transactional SQL migration runner
├── migrations/             # NNN_description.sql files (shared by src/ and dist/)
├── test/
│   ├── helpers.ts          # buildTestApp(): isolated app on an in-memory database
│   ├── app.test.ts         # HTTP-level tests
│   └── migrate.test.ts     # Migration runner tests
├── dist/                   # Compiled output (git-ignored)
├── tsconfig.json           # Strict type-check config (src + test, no emit)
├── tsconfig.build.json     # Build config (src → dist)
├── vitest.config.ts
├── .env.example
├── CLAUDE.md / AGENTS.md   # Guidance for AI coding agents
└── PROBLEM_STATEMENT.md    # Original brief
```

The app factory (`src/app.ts`) is kept separate from the listener (`src/server.ts`), so tests can
build any number of isolated app instances, each with its own in-memory database, without binding
ports.

## TypeScript setup

- **Strict mode** plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- **Modules:** `module`/`moduleResolution` = `nodenext`. Relative imports use the real `.ts`
  extension (`import { createApp } from './app.ts'`). `rewriteRelativeImportExtensions` turns them
  into `.js` in `dist/`.
- **`erasableSyntaxOnly` + `verbatimModuleSyntax`:** only type syntax that can be stripped is
  allowed (no `enum`, `namespace` or parameter properties), and type-only imports use `import type`.
  This is what lets Node run `src/*.ts` directly in development, with no transpiler dependency.
- **Two configs:** `tsconfig.json` type-checks everything (sources, tests, Vitest config) without
  emitting. `tsconfig.build.json` compiles only `src/` into `dist/` with source maps.

## Database and migrations

- **Engine:** SQLite 3 via `better-sqlite3`.
- **Pragmas:** `journal_mode=WAL` (readers do not block the writer), `foreign_keys=ON`,
  `busy_timeout=5000` (wait for the write lock instead of failing immediately).
- **Migrations:** plain SQL files in the top-level `migrations/` directory, named `NNN_description.sql`
  (for example `001_products.sql`). On startup, every file not yet recorded in the
  `schema_migrations` table is applied in filename order, **each inside its own transaction**. A
  failing migration is rolled back completely and is not recorded.
- **Rules:** migrations are append-only. Add a new file to change the schema and never edit one
  that has already been applied. Use `CHECK`, `UNIQUE` and foreign-key constraints so the database
  itself enforces invariants (for example `inventory >= 0`).
- **Money:** amounts are stored as integer minor units (cents), never as floating point.

Inspect the local database:

```bash
sqlite3 data/cartlogic.db '.tables'
```

## Testing

```bash
npm test
```

- Tests use **Vitest** with **Supertest** for HTTP assertions.
- `test/helpers.ts#buildTestApp()` returns `{ app, db }` backed by a fresh `:memory:` database, so
  tests never share state and never touch `data/`.
- The suite targets business rules and failure modes, not raw coverage. As domain features land,
  tests will cover **concurrent and repeated** operations: parallel checkouts against limited
  stock, retried checkouts with the same idempotency key, and races for a single coupon. These tests
  assert invariants (remaining stock, order count, coupon redemptions), not only status codes.

## API

Implemented so far:

| Method | Path      | Description                         | Success |
| ------ | --------- | ----------------------------------- | ------- |
| GET    | `/`       | Hello world                         | `200 {"message":"Hello, World!"}` |
| GET    | `/health` | Liveness + database connectivity    | `200 {"status":"ok","database":"ok"}` |

Planned surface (to be documented in full, with request and response bodies, status codes and
error cases, as each endpoint is implemented):

| Area      | Endpoint (planned)                         | Notes |
| --------- | ------------------------------------------ | ----- |
| Products  | `GET /products`                            | Seeded catalogue with price and inventory |
| Carts     | `POST /carts`, `GET /carts/:id`            | Create and view, with line prices and totals |
| Cart items| `POST /carts/:id/items`, `PATCH`/`DELETE /carts/:id/items/:productId` | Add, change quantity, remove |
| Checkout  | `POST /carts/:id/checkout`                 | Optional coupon. Idempotent via `Idempotency-Key` header |
| Orders    | `GET /orders/:id`                          | Immutable snapshot of purchased lines and totals |
| Admin     | `POST /admin/coupons`                      | Generate a coupon for an eligible, unrewarded milestone |
| Admin     | `GET /admin/report`                        | Read-only sales, discount and coupon summary |

All `/admin/*` routes are administrative operations. Authentication is out of scope for this
exercise.

## Error format

Every error response has the same shape:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route GET /nope not found"
  }
}
```

`code` is a stable, machine-readable identifier that clients can branch on. `message` is
human-readable. Some errors also carry a `details` object. Current codes:

| HTTP | Code             | When |
| ---- | ---------------- | ---- |
| 400  | `INVALID_JSON`   | Request body is not valid JSON |
| 404  | `NOT_FOUND`      | Unknown route |
| 500  | `INTERNAL_ERROR` | Unexpected server error (details are logged, never leaked) |

## Roadmap

- [x] Express server with hot reload
- [x] TypeScript on Node.js 26 LTS
- [x] SQLite persistence with transactional migrations
- [x] Vitest + Supertest harness on isolated in-memory databases
- [ ] Product catalogue schema + seed data (≥ 5 products, one with limited stock)
- [ ] Carts and cart items with validation
- [ ] Idempotent, concurrency-safe checkout producing immutable orders
- [ ] Coupon milestones, generation and single-use redemption
- [ ] Admin reporting
- [ ] Concurrency and retry test scenarios
- [ ] `DECISIONS.md`

## Contributing

- Work on `main` in small, focused commits using
  [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Run `npm run check` (typecheck + build + tests) before committing.
- See [`CLAUDE.md`](./CLAUDE.md) / [`AGENTS.md`](./AGENTS.md) for project conventions (money,
  transactions, idempotency, error codes).

## License

[GPL-3.0](./LICENSE)
