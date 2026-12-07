# cartlogic

A reliable checkout and rewards service for an ecommerce store, built with **TypeScript**,
**Node.js 26 LTS**, **Express 5** and **SQLite**.

Customers create carts, add products and check out. After every *n*th successfully placed order, a
discount coupon worth _x_% off becomes available. The service is built to stay correct when
requests are **retried**, run **concurrently**, or **compete** for the same inventory or coupon.

| Document                                         | What it covers                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| [`DECISIONS.md`](./DECISIONS.md)                 | Invariants, chosen semantics, design decisions, concurrency/idempotency strategy, money rules, deferrals, scaling, AI usage |
| [`docs/openapi.json`](./docs/openapi.json)       | **OpenAPI 3.1 specification**, generated from the code's schemas. Live at `/openapi.json`, interactive at `/docs`           |
| [`docs/API.md`](./docs/API.md)                   | Narrative API guide: semantics, retries, reconciliation, examples                                                           |
| [`scripts/demo.sh`](./scripts/demo.sh)           | Executable walkthrough of the whole API against a running server                                                            |
| [`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md) | The original brief                                                                                                          |

### Guarantees at a glance

- **No overselling.** Checkout re-checks stock inside a lock-first (`BEGIN IMMEDIATE`) transaction,
  and `CHECK (inventory >= 0)` backs it up.
- **Retry-safe checkout.** The cart is the idempotency key. A repeated checkout returns the original
  order (`200`, `Idempotent-Replayed: true`) and creates nothing new.
- **Coupons are single-use and never lost.** Redemption is claimed inside the checkout transaction,
  so a failed checkout rolls it back. Concurrent redeemers: exactly one wins.
- **One coupon per milestone.** Every *n*th order unlocks a coupon for the latest milestone, generated
  on admin request. Admins can also issue manual coupons at any time, which never affect milestones.
- **Exact money.** Integer cents with half-up rounding. Totals can never go negative.
- **Explainable orders.** Line items are snapshotted at checkout. Later product changes never alter an order.
- **Reconciling, read-only report.** Computed from one consistent snapshot and self-checked.

These hold across separate database connections, not just within one process. The test suite
drives competing checkouts from worker threads, each with its own connection.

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
- [Status](#status)
- [Contributing](#contributing)
- [License](#license)

## Tech stack

| Concern        | Choice                                   | Why                                                                                                                                  |
| -------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Language       | TypeScript 7 (strict, ES modules)        | Type safety for domain logic. `erasableSyntaxOnly` keeps sources runnable by Node directly                                           |
| Runtime        | Node.js 26 LTS ("Lithium")               | Active LTS. Built-in type stripping, `--watch` and `--env-file` remove the need for ts-node/tsx/nodemon/dotenv                       |
| HTTP framework | Express 5                                | Small and well known, with native async error handling                                                                               |
| Database       | SQLite via `better-sqlite3`              | Embedded with no external service. Real ACID transactions and constraints. The synchronous API keeps transaction boundaries explicit |
| Hot reload     | `node --watch src/server.ts`             | Runs the `.ts` sources directly and restarts on changes to any imported module                                                       |
| Build          | `tsc` → `dist/`                          | Production runs plain compiled JavaScript. Relative `.ts` imports are rewritten to `.js`                                             |
| API contract   | Zod 4 + `@asteasolutions/zod-to-openapi` | One schema per body validates requests, types responses and generates the OpenAPI 3.1 spec                                           |
| API docs UI    | `swagger-ui-express`                     | Interactive documentation at `/docs`                                                                                                 |
| Code docs lint | `oxlint` + `eslint-plugin-jsdoc`         | Every function, method, interface, member and exported constant needs JSDoc with matching `@param`/`@returns`                        |
| Formatting     | Prettier (default config)                | One style everywhere, no style debates; `format:check` is part of `npm run check`                                                    |
| Tests          | Vitest + Supertest                       | Fast ESM-native runner. HTTP-level assertions without opening a port                                                                 |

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

| Variable                  | Default               | Description                                                               |
| ------------------------- | --------------------- | ------------------------------------------------------------------------- |
| `PORT`                    | `3000`                | HTTP port to listen on                                                    |
| `DATABASE_PATH`           | `./data/cartlogic.db` | Path to the SQLite database file. Use `:memory:` for a throwaway database |
| `COUPON_NTH_ORDER`        | `5`                   | **n**: every nth successfully placed order unlocks one coupon             |
| `COUPON_DISCOUNT_PERCENT` | `10`                  | **x**: percentage discount granted by each coupon                         |

Numeric values must be positive integers. The process refuses to start if they are not.

## Scripts

| Command                 | Description                                                                      |
| ----------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`           | Start the server from `src/*.ts` with hot reload (`node --watch`)                |
| `npm run build`         | Type-check and compile `src/` to `dist/` (cleans `dist/` first)                  |
| `npm start`             | Start the compiled server (`dist/server.js`). Run `npm run build` first          |
| `npm run typecheck`     | Type-check sources and tests without emitting                                    |
| `npm run lint`          | JSDoc lint (oxlint + eslint-plugin-jsdoc) over `src`, `scripts` and test helpers |
| `npm run format`        | Format the whole repository with Prettier                                        |
| `npm run format:check`  | Fail if any file isn't Prettier-formatted                                        |
| `npm run openapi`       | Regenerate `docs/openapi.json` from the schemas. Tests fail if it is stale       |
| `npm test`              | Run the full test suite once                                                     |
| `npm run test:watch`    | Run Vitest in watch mode                                                         |
| `npm run test:coverage` | Run tests with a V8 coverage report (`coverage/`)                                |
| `npm run check`         | Typecheck, lint, format check, build and test, the full pre-push gate            |

## Project structure

```
.
├── src/
│   ├── app.ts              # createApp({ db, config }): Express app factory (no side effects)
│   ├── server.ts           # Entrypoint: config → database → listen, graceful shutdown
│   ├── config.ts           # Typed environment parsing and validation (n, x, port, db path)
│   ├── errors.ts           # Error codes → HTTP status, AppError, invariant()
│   ├── money.ts            # Integer-cent arithmetic, half-up percentage discount
│   ├── validation.ts       # parseBody(): Zod issue → VALIDATION_ERROR contract
│   ├── models/             # Domain models, one per file, type-only, with detailed docs
│   │   ├── product.ts, cart.ts (Cart + CartStatus), cart-line.ts
│   │   ├── order.ts, order-item.ts, coupon.ts
│   │   ├── product-sales.ts, order-totals.ts, coupon-counts.ts   # report read models
│   │   └── index.ts        # Barrel + model map and shared conventions
│   ├── api/
│   │   ├── zod.ts          # Zod instance with .openapi() metadata support
│   │   ├── requests.ts     # Strict request body schemas (validation + spec)
│   │   ├── responses.ts    # Strict response schemas; service types are z.infer of these
│   │   ├── openapi.ts      # Operation registry → OpenAPI 3.1 document
│   │   └── contract.ts     # Test-time check of every response against its operation
│   ├── db/
│   │   ├── index.ts        # openDatabase(): pragmas (WAL, FKs, busy timeout) + migrations
│   │   ├── migrate.ts      # Ordered, concurrency-safe SQL migration runner
│   │   ├── tx.ts           # writeTransaction (BEGIN IMMEDIATE, busy → DatabaseBusyError), readTransaction
│   │   ├── errors.ts       # DatabaseBusyError (driver-level; mapped to 503 by the HTTP layer)
│   │   ├── store.ts        # DataStore: repositories + write/read units of work (the services' only view of persistence)
│   │   └── repositories/   # ALL SQL lives here: products, carts, orders, coupons, reports
│   ├── services/           # Business rules only (no SQL); each takes a DataStore and decides what is atomic
│   │   ├── products.ts
│   │   ├── carts.ts
│   │   ├── checkout.ts     # Atomic, idempotent checkout + coupon redemption
│   │   ├── orders.ts
│   │   ├── coupons.ts      # Milestones and coupon generation
│   │   └── reports.ts
│   └── routes/             # Thin Express routers: parse → service → respond
│       ├── products.ts, carts.ts, orders.ts
│       └── admin.ts        # Everything administrative lives under /admin
├── migrations/
│   ├── 001_initial_schema.sql   # Tables + invariant-enforcing constraints
│   └── 002_seed_products.sql    # Six products, one limited to 3 units
├── test/
│   ├── helpers.ts               # buildTestApp(): isolated app on an in-memory database
│   ├── support/                 # Worker-thread harness for multi-connection tests
│   ├── concurrency.test.ts      # Races, retries, multi-connection contention, lock timeouts
│   ├── checkout.test.ts, coupons.test.ts, carts.test.ts, products.test.ts, report.test.ts
│   ├── schema.test.ts           # Database constraints reject invariant violations
│   ├── repositories.test.ts     # Data layer in isolation: mapping, conditional writes, rollback
│   ├── architecture.test.ts     # Enforces the layering (no SQL outside src/db, import rules)
│   ├── openapi.test.ts          # Spec validity, staleness, routing, contract-checker behaviour
│   ├── money.test.ts, migrate.test.ts, app.test.ts
├── docs/
│   ├── openapi.json             # Generated OpenAPI 3.1 spec (npm run openapi)
│   └── API.md                   # Narrative API guide
├── scripts/
│   ├── demo.sh                  # Executable API walkthrough
│   └── generate-openapi.ts      # Writes docs/openapi.json
├── DECISIONS.md
├── dist/                   # Compiled output (git-ignored)
├── tsconfig.json           # Strict type-check config (src + test, no emit)
├── tsconfig.build.json     # Build config (src → dist)
├── vitest.config.ts
├── .env.example
├── CLAUDE.md / AGENTS.md   # Guidance for AI coding agents
└── PROBLEM_STATEMENT.md    # Original brief
```

### Architecture

```
HTTP ─▶ routes (src/routes)        parse & validate (Zod) → call service → respond
          │
          ▼
        services (src/services)    business rules, idempotency, pricing, coupons;
          │                         decide what is atomic: store.write(() => …) / store.read(…)
          ▼
        DataStore (src/db/store.ts) repositories + transaction boundaries
          │
          ▼
        repositories (src/db/repositories)  all SQL, rows → models, conditional writes
          │
          ▼
        better-sqlite3 ─▶ SQLite (WAL)   constraints as the last line of defence
```

Services contain no SQL and never see the driver. They depend only on the `DataStore` interface.
Both layers speak the domain models in `src/models/`, which are type-only and one per file, with
each documenting its lifecycle, fields and invariants. Services map models to API views. The
three shapes are kept separate on purpose: rows (`src/db`), models (`src/models`) and views
(`src/api/responses.ts`). `test/architecture.test.ts` enforces these rules. See `DECISIONS.md`
("Layered architecture with a repository-based data store").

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
- **Migrations:** plain SQL files in the top-level `migrations/` directory, named `NNN_description.sql`.
  On startup, every file not yet recorded in the `schema_migrations` table is applied in filename
  order, **each inside its own `BEGIN IMMEDIATE` transaction**, which re-checks whether another
  instance applied it first. A failing migration is rolled back completely and is not recorded.
- **Seed data:** `002_seed_products.sql` loads six products, including `limited-edition-print`
  with only 3 units. To reset all state, delete `data/`.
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
- The suite targets business rules and failure modes, not raw coverage. Every test asserts
  invariants (remaining stock, order count, coupon redemptions, cart state), not only status codes.
- **`test/concurrency.test.ts`** covers competing and repeated operations at two levels:
  - _Overlapping HTTP requests:_ 10 simultaneous checkouts for the last 3 units, the same checkout
    fired 8×, 6 carts racing for one coupon, and concurrent coupon generation.
  - _Separate connections:_ worker threads, each with its own SQLite connection to a shared
    database file, released together from a barrier. They behave like separate app instances.
    These tests found and now guard against two startup races (see `DECISIONS.md` §4).
  - _Lock timeout:_ a held write lock produces a retryable `503 SERVICE_BUSY`.
- `test/schema.test.ts` proves the database itself rejects invariant-violating writes, and
  `test/report.test.ts` reconciles the report against the order and coupon listings.
- **Every HTTP response in the suite is contract-checked.** `buildTestApp()` enables a middleware
  that validates each JSON response against its OpenAPI operation: the status must be documented,
  the body must match the strict schema, and an error code must be one the operation documents.
  A violation turns the response into a 500 and fails the test. `test/openapi.test.ts` proves the
  checker catches each kind of drift, validates the spec against the OpenAPI 3.1 schema, and fails
  if `docs/openapi.json` is stale.

## API

- **OpenAPI 3.1 spec:** [`docs/openapi.json`](./docs/openapi.json), also served live at
  `GET /openapi.json`. Import it into Postman or Insomnia, or generate a client from it.
- **Interactive docs:** open <http://localhost:3000/docs> while the server runs (Swagger UI, with
  try-it-out).
- **Narrative guide:** [`docs/API.md`](./docs/API.md) explains semantics, retries and report
  reconciliation, with examples.

The spec is generated from the same Zod schemas that validate requests and type responses, and the
test suite checks every response against it, so it cannot silently drift from the code. After
changing an endpoint, run `npm run openapi` and commit `docs/openapi.json`.

| Method | Path                              | Description                                                                       | Success             |
| ------ | --------------------------------- | --------------------------------------------------------------------------------- | ------------------- |
| GET    | `/products`                       | List the catalogue                                                                | 200                 |
| GET    | `/products/:productId`            | One product                                                                       | 200                 |
| POST   | `/carts`                          | Create an empty cart                                                              | 201                 |
| GET    | `/carts/:cartId`                  | View a cart with live prices, line totals, subtotal and stock flags               | 200                 |
| POST   | `/carts/:cartId/items`            | Add a product `{ productId, quantity }`                                           | 201                 |
| PATCH  | `/carts/:cartId/items/:productId` | Set a line's quantity `{ quantity }`                                              | 200                 |
| DELETE | `/carts/:cartId/items/:productId` | Remove a line                                                                     | 200                 |
| POST   | `/carts/:cartId/checkout`         | Place the order, optional `{ couponCode }`. Retry-safe                            | 201 (200 on replay) |
| GET    | `/orders/:orderId`                | Order snapshot                                                                    | 200                 |
| POST   | `/admin/coupons`                  | **Admin:** generate the coupon for the latest unrewarded milestone                | 201                 |
| POST   | `/admin/coupons/manual`           | **Admin:** issue a coupon anytime, with a chosen percent and optional custom code | 201                 |
| GET    | `/admin/coupons`                  | **Admin:** list coupons and their status                                          | 200                 |
| GET    | `/admin/orders`                   | **Admin:** list orders                                                            | 200                 |
| PATCH  | `/admin/products/:productId`      | **Admin:** change price and/or inventory                                          | 200                 |
| GET    | `/admin/report`                   | **Admin:** read-only sales, discount and coupon summary                           | 200                 |
| GET    | `/health`                         | Liveness + database connectivity                                                  | 200                 |
| GET    | `/openapi.json`                   | The OpenAPI 3.1 document                                                          | 200                 |
| GET    | `/docs`                           | Swagger UI (HTML)                                                                 | 200                 |

All `/admin/*` routes are administrative. Authentication is out of scope for this exercise.

Try it end to end:

```bash
COUPON_NTH_ORDER=2 DATABASE_PATH=./data/demo.db npm run dev   # terminal 1
./scripts/demo.sh                                              # terminal 2
```

## Error format

Every error response has the same shape:

```json
{
  "error": {
    "code": "INSUFFICIENT_INVENTORY",
    "message": "Not enough inventory to fulfil the cart",
    "details": {
      "items": [
        { "productId": "limited-edition-print", "requested": 3, "available": 1 }
      ]
    }
  }
}
```

`code` is stable and machine-readable, and each code always maps to the same HTTP status (400
malformed, 404 missing, 409 state conflict, 422 unprocessable, 503 retryable lock timeout).
`details` carries code-specific context. The full catalogue is in
[`docs/API.md`](./docs/API.md#error-format).

## Status

All requirements in the brief are implemented: products and seed data, carts, idempotent and
concurrency-safe checkout with coupons, immutable orders, admin coupon generation and reporting,
API documentation, automated tests including concurrency and retry scenarios, and `DECISIONS.md`.
Deliberately deferred items (authentication, payments, reservations, pagination and more) are
listed with reasons in [`DECISIONS.md` §7](./DECISIONS.md#7-implemented-vs-deferred).

## Contributing

- Work on `main` in small, focused commits using
  [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Run `npm run format`, then `npm run check` (typecheck + JSDoc lint + format check + build +
  tests) before committing. Formatting is Prettier's defaults; don't hand-format.
- Reformat-only commits are listed in `.git-blame-ignore-revs`. Run
  `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so `git blame` skips them.
- Document every new function, method, interface, member and exported constant with JSDoc:
  a summary, `@param name - …` for each parameter, `@returns`, and `@throws` for each error,
  including `AppError` codes with their status. No types in JSDoc, since TypeScript provides them.
  `npm run lint` enforces this.
- See [`CLAUDE.md`](./CLAUDE.md) / [`AGENTS.md`](./AGENTS.md) for project conventions (money,
  transactions, idempotency, error codes).

## License

[GPL-3.0](./LICENSE)
