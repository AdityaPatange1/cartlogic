# CLAUDE.md

Guidance for Claude Code when working in this repository. The full brief is in
[`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md). Read it before making design decisions.

## Project

**cartlogic** is the backend for an ecommerce store's checkout and rewards service. Customers
create carts, add products and check out. After every *n*th successfully placed order, a coupon
worth _x_% off becomes available.

The CRUD part is easy. What gets evaluated is **correctness under retries, concurrency and
contention**: no overselling, no duplicate orders, no double-redeemed or lost coupons, and reports
that reconcile. The brief sets a **4–6 hour** timebox. Prefer a small, coherent, well-reasoned
solution over broad feature coverage, and record what was deferred in `DECISIONS.md`.

## Stack and commands

- **TypeScript 7** (strict) on **Node.js 26 LTS "Lithium"** (≥ 26.13.0, `.nvmrc` = `lts/lithium`), ES modules, Express 5
- SQLite through `better-sqlite3` (synchronous API, WAL mode)
- Vitest + Supertest for tests

```bash
npm install            # install deps (builds better-sqlite3 natively)
npm run dev            # run src/*.ts directly with hot reload (node --watch + native type stripping)
npm run typecheck      # tsc --noEmit over src, test and vitest config
npm run lint           # JSDoc lint: every element documented, @param names match
npm run format         # Prettier, default config (run before committing)
npm run openapi        # regenerate docs/openapi.json (tests fail if it is stale)
npm run build          # tsc -p tsconfig.build.json → dist/
npm start              # run compiled dist/server.js
npm test               # run the test suite once
npm run test:watch     # vitest in watch mode
npm run test:coverage  # coverage report (v8)
npm run check          # typecheck + lint + format:check + build + test (run before committing or pushing)
```

Configuration comes from environment variables. See `.env.example`. A local `.env` is loaded
automatically if present.

| Variable                  | Default               | Meaning                                        |
| ------------------------- | --------------------- | ---------------------------------------------- |
| `PORT`                    | `3000`                | HTTP port                                      |
| `DATABASE_PATH`           | `./data/cartlogic.db` | SQLite file (`:memory:` for ephemeral)         |
| `COUPON_NTH_ORDER`        | `5`                   | `n`: every nth successful order earns a coupon |
| `COUPON_DISCOUNT_PERCENT` | `10`                  | `x`: coupon discount percentage                |

## Layout

```
src/
  app.ts            # createApp({ db, config }): Express app factory (no listen)
  server.ts         # entrypoint: loads config, opens DB, listens, graceful shutdown
  config.ts         # typed env parsing and validation
  errors.ts         # ERROR_STATUS (code → HTTP status), AppError, invariant()
  money.ts          # integer-cent helpers, half-up percentDiscount
  validation.ts     # parseBody(schema, body): Zod issue → VALIDATION_ERROR contract
  models/           # domain models, ONE per file, type-only, documented (see index.ts for the map)
  api/
    zod.ts          # the Zod instance with .openapi(); always import z from here
    requests.ts     # strict request body schemas (validate + document)
    responses.ts    # strict response schemas; service view types are z.infer of these
    openapi.ts      # operation registry → OpenAPI 3.1 document (OPERATIONS for the contract checker)
    contract.ts     # validates every JSON response against its operation (enabled in tests)
  db/
    index.ts        # openDatabase(path): busy timeout, WAL (with retry), FKs, migrations
    migrate.ts      # applies migrations/NNN_name.sql, one BEGIN IMMEDIATE tx each, race-safe
    tx.ts           # writeTransaction (BEGIN IMMEDIATE; SQLITE_BUSY → DatabaseBusyError), readTransaction
    errors.ts       # DatabaseBusyError (app maps it to 503 SERVICE_BUSY)
    store.ts        # DataStore = repositories + write/read units of work + ping
    repositories/   # ALL SQL: products, carts, orders, coupons, reports (statements prepared once)
  services/         # business rules only, no SQL: products, carts, checkout, orders, coupons, reports
  routes/           # thin routers: products, carts (incl. checkout), orders, admin
migrations/         # 001 schema + constraints, 002 seed products (repo root; shared by src/ and dist/)
test/
  helpers.ts        # buildTestApp(couponOverrides): app on a fresh :memory: database
  support/          # worker-thread harness: separate connections released from a barrier
  *.test.ts
docs/openapi.json   # generated OpenAPI 3.1 spec (npm run openapi); test fails if stale
docs/API.md         # narrative API guide (semantics, retries, reconciliation)
scripts/demo.sh     # executable API walkthrough
DECISIONS.md        # design decisions (update when semantics change)
```

Keep the app factory free of side effects so tests can build isolated instances. Domain logic
lives in `src/services/`. Each service takes a `DataStore` and decides what is atomic by wrapping the
unit of work in `store.write(() => …)` (or `store.read` for consistent multi-query reads). Route
handlers stay thin: parse and validate, call the service, respond.

**Layering rules (enforced by `test/architecture.test.ts`):**

- SQL, `prepare`/`exec`/`pragma` and `better-sqlite3` appear only under `src/db/`. A new query
  means a new repository method returning a record type, never SQL in a service.
- Services import from `src/db/` only `import type { DataStore }`.
- Domain models live in `src/models/`, one exported interface per file, type-only (no runtime
  code, no imports from other layers). Import them with `import type`. A new concept gets a new
  file with the same level of documentation: purpose, lifecycle, every field's meaning, units and
  constraints, the invariants it takes part in, and where each is enforced. Update the field
  docs whenever behaviour or constraints change.
- Keep the three shapes separate: rows (repositories map them), models (`src/models`), and API
  views (`src/api/responses.ts`, mapped by services). Don't return a model directly as a response.
- Routes import from `src/db/` only the `DataStore` type.
- `src/db/` never imports services, routes, `src/api`, `src/errors.ts` or the app. Repositories
  return `undefined` or `false` for "not found" or "didn't apply". The _service_ turns that into an
  `AppError`.
- Race-critical writes are conditional repository operations that report whether they applied
  (`decrementInventory`, `claim`, `markCheckedOut`). Keep check-and-write in a single statement.
  Throw `AppError` for client-facing failures. New codes go in `ERROR_STATUS`, in `ERROR_DOCS`
  (`src/api/openapi.ts`, which the compiler enforces), and in `docs/API.md`.

## Code documentation (JSDoc)

Every element in `src/`, `scripts/` and the test helpers carries JSDoc, enforced by `npm run lint`
(oxlint with eslint-plugin-jsdoc). This covers functions, arrow functions assigned to variables,
classes, methods, class properties, interfaces and their members, type aliases, exported
constants, and function-valued properties of returned objects (repository methods, DataStore).
Style:

- Start with a one-sentence summary. Then, for anything non-obvious, a paragraph on _why_ and on
  the invariants involved (see `src/services/checkout.ts` for the reference level of detail).
- `@param name - description` for every parameter, including destructured option fields
  (`@param options.optional - …`). Use `@returns` for every non-void return.
- `@throws` for every failure a caller can observe. For services, list each `AppError` code with
  its HTTP status, plus `DatabaseBusyError` for write units of work.
- Add `@example` for helpers whose behaviour is easiest to show (money, normalisation, replays).
- No `{types}` in JSDoc (TypeScript has them) and no `@module` (use a plain file-overview comment).
- Service functions name the endpoint they serve, e.g. ``(`POST /carts/:cartId/checkout`)``.
- Keep comments true. When behaviour changes, update the JSDoc in the same commit.

## API contract (OpenAPI)

The OpenAPI document is generated from Zod schemas, and every response in the test suite is
checked against it. To add or change an endpoint:

1. Define or adjust the request schema in `src/api/requests.ts` (`z.strictObject`) and parse the
   body with `parseBody(Schema, req.body)` in the route.
2. Define or adjust the response schema in `src/api/responses.ts` (strict), and type the service
   result as `z.infer` of it.
3. Register the operation in `src/api/openapi.ts` with `operation({...})`: operationId, tags,
   params, body, success responses (and headers), and **every error code it can return**.
   Mark admin routes with `admin: true`.
4. Run `npm run openapi` and commit `docs/openapi.json`. Update `docs/API.md` if semantics changed.

If a test returns an undocumented status, an off-schema body or an undocumented error code, the
contract checker turns it into a 500 naming the violation. Fix the spec or the code. Never
loosen the checker.

## Chosen semantics (do not change without updating DECISIONS.md)

- Checkout charges the **current** product price. The cart view shows live prices. No price locking.
- Carts never reserve stock. Add/update fail fast if quantity > stock, and checkout re-validates and
  rejects the whole cart (`INSUFFICIENT_INVENTORY`, every short line in `details.items`).
- Adding a product already in the cart is `409 ITEM_ALREADY_IN_CART`. `PATCH` sets absolute quantities.
- The **cart is the checkout idempotency key**: a repeat with the same coupon (or none) replays the
  original order (`200`, `Idempotent-Replayed: true`). A different coupon gets `409 CART_ALREADY_CHECKED_OUT`.
- No payment step: a successful checkout is payment success.
- Milestones count **every** placed order. `POST /admin/coupons` rewards only the **latest**
  reached milestone (`floor(orders / n) * n`). Older unrewarded milestones are forfeited. Coupons
  snapshot `x`, are bearer codes, single-use, have no expiry, and allow one per order.
- `POST /admin/coupons/manual` issues `kind: manual` coupons (no milestone) at any time. The admin
  must give `discountPercent` (no default), and may give a custom `code` (case-insensitive, unique;
  a taken code is `409 COUPON_CODE_TAKEN`). Manual coupons redeem like any other but never affect
  milestones. The report counts them, with a `byKind` breakdown.
- Discount = half-up `subtotal * x / 100`, capped at subtotal. Checkout validation order: cart →
  empty → stock → coupon.

## Domain requirements (summary)

- **Products**: id, name, unit price, available inventory. Seed ≥ 5 products, including at least
  one with limited stock.
- **Carts**: create, add item, change quantity, remove item, view with prices and totals. Invalid
  products or quantities must be rejected. A cart can be checked out **at most once**. The
  behaviour when price or stock changes between add-to-cart and checkout must be decided and documented.
- **Checkout → Order**: validates the cart and creates an order. Retries must not create a second
  order or decrement inventory twice. Concurrent checkouts must not oversell. Orders snapshot
  everything needed to explain their total, even if product data changes later.
- **Coupons**: an admin requests generation. A coupon is generated only when an unrewarded
  milestone (every *n*th order) has been reached, at most one per milestone. Each coupon is
  redeemed at most once, is never consumed by a failed checkout, and is never redeemed by two
  concurrent checkouts. The discount is deterministic, and a total never goes negative.
- **Admin report**: quantity sold per product, gross revenue, total discounts, net revenue,
  coupons generated/available/redeemed, and total successful orders. It must reconcile with the
  stored orders and coupons and must be read-only.

## Invariants to protect

Every change should keep these true. Tests should try to break them.

1. `inventory >= 0` for every product. Sold quantity never exceeds stock.
2. One cart produces at most one order.
3. A repeated checkout of the same cart returns the original outcome and has no new
   side effects.
4. A coupon has at most one redemption. A failed checkout never consumes a coupon.
5. At most one coupon per milestone, and only for milestones that have been reached.
6. `order.total = subtotal - discount`, with `0 <= discount <= subtotal`, all in integer minor units.
7. Order lines are immutable snapshots (name, unit price, quantity, line total).
8. Report figures equal aggregates over persisted orders and coupons. Reading a report never writes.

## Engineering conventions

- **TypeScript**: strict mode with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
  Import relative modules with the `.ts` extension (`./app.ts`). tsc rewrites them to `.js` for
  `dist/`. Use `import type` for type-only imports (`verbatimModuleSyntax`). Only erasable syntax is
  allowed (`erasableSyntaxOnly`): no `enum`, `namespace` or constructor parameter properties. Use
  union types or `as const` objects instead. This lets Node run the sources directly in dev. Type
  SQLite rows explicitly with interfaces and avoid `any`.
- **Money**: store and compute in integer minor units (cents). Never use floats for money. Define
  one rounding rule for percentage discounts (for example floor or round-half-up on cents) and use
  it everywhere. Document it.
- **Transactions**: every state change that touches several rows (checkout, coupon generation,
  cart mutation) runs inside one SQLite transaction. Use `db.transaction(fn).immediate()` so the
  write lock is taken up front. Re-check stock and coupon state inside the transaction, not before
  it. Prefer conditional updates (`UPDATE ... SET qty = qty - ? WHERE id = ? AND qty >= ?`, then
  check `changes`) and unique constraints over read-then-write.
- **Concurrency note**: `better-sqlite3` is synchronous, so one Node process runs a transaction to
  completion before handling the next request. That makes single-instance correctness easy, but do
  not rely on it alone. Write the logic so it stays correct with several processes sharing a
  database (locks, constraints, conditional updates). `DECISIONS.md` must explain the
  multi-instance story.
- **Idempotency**: the cart is the idempotency key for checkout (see Chosen semantics), backed by
  `UNIQUE(orders.cart_id)`. Any new non-idempotent operation needs its own retry story: a natural
  key, a unique constraint, or a stored `Idempotency-Key`.
- **Errors**: return JSON of the form `{ "error": { "code": "SCREAMING_SNAKE", "message": "...", "details"?: {} } }`.
  Use stable, distinguishable codes (for example `PRODUCT_NOT_FOUND`, `INVALID_QUANTITY`,
  `INSUFFICIENT_INVENTORY`, `CART_ALREADY_CHECKED_OUT`, `COUPON_INVALID`, `COUPON_ALREADY_REDEEMED`,
  `IDEMPOTENCY_KEY_REUSED`, `MILESTONE_NOT_REACHED`) with appropriate HTTP status codes
  (400/404/409/422).
- **Admin endpoints** live under `/admin/*`. Authentication is out of scope, but the boundary must
  be clear.
- **Migrations**: add a new numbered `.sql` file. Never edit a migration that has already been
  applied. Use `CHECK` constraints for invariants SQLite can enforce (for example `inventory >= 0`,
  `quantity > 0`).
- Keep code focused and readable, in proportion to the timebox. No speculative abstractions.

## Testing expectations

- Every test uses `buildTestApp()` (a fresh `:memory:` database) for isolation.
- Fewer, meaningful tests beat broad shallow coverage. Each important business rule and failure
  mode should have a test.
- **Required**: at least one test that runs _competing or repeated_ operations. Examples: fire N
  checkouts concurrently with `Promise.all` for a product with limited stock, retry a checkout with
  the same cart, or race two checkouts that use the same coupon. Then assert the
  invariants (stock, order count, coupon redemptions), not only status codes.
- Run `npm run format` and then `npm run check` before every commit. Do not commit with type errors,
  lint errors, unformatted files, a failing build or failing tests.
- Formatting is Prettier with its default config (`.prettierrc` is `{}`). Don't hand-format or add
  style options. If a commit only reformats, add its hash to `.git-blame-ignore-revs`.

## Deliverables checklist

- [x] Working service with seed data/migrations and repeatable setup (`README.md`)
- [x] API documentation for every endpoint: request, response, status codes, error cases (`README.md` or OpenAPI)
- [x] Automated tests, including concurrency and retry scenarios
- [x] `DECISIONS.md`: invariants, ambiguities and chosen semantics, ≥ 5 decisions in the
      _Context / Options / Choice / Why / Consequences_ format, the transaction/concurrency/idempotency
      strategy, money and rounding rules, the error model, what was implemented vs deferred,
      multi-instance evolution, AI usage with a concrete correction example, and next two hours
- [ ] Approximate time spent stated in the submission (placeholder at the top of `DECISIONS.md`)

## Git workflow

- Work on `main` and commit in small, meaningful increments using Conventional Commits
  (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`).
- **All commits are authored and committed as `Aditya Patange <contact.adityapatange@gmail.com>`.**
- **Never add `Co-Authored-By` trailers or any AI/Claude attribution** to commit messages, PR
  descriptions or repository content.
- Do not push unless asked.
