# CLAUDE.md

Guidance for Claude Code when working in this repository. The full brief is in
[`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md). Read it before making design decisions.

## Project

**cartlogic** is the backend for an ecommerce store's checkout and rewards service. Customers
create carts, add products and check out. After every *n*th successfully placed order, a coupon
worth *x*% off becomes available.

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
npm run build          # tsc -p tsconfig.build.json → dist/
npm start              # run compiled dist/server.js
npm test               # run the test suite once
npm run test:watch     # vitest in watch mode
npm run test:coverage  # coverage report (v8)
npm run check          # typecheck + build + test (run before committing or pushing)
```

Configuration comes from environment variables. See `.env.example`. A local `.env` is loaded
automatically if present.

| Variable                  | Default               | Meaning                                  |
| ------------------------- | --------------------- | ---------------------------------------- |
| `PORT`                    | `3000`                | HTTP port                                |
| `DATABASE_PATH`           | `./data/cartlogic.db` | SQLite file (`:memory:` for ephemeral)   |
| `COUPON_NTH_ORDER`        | `5`                   | `n`: every nth successful order earns a coupon |
| `COUPON_DISCOUNT_PERCENT` | `10`                  | `x`: coupon discount percentage          |

## Layout

```
src/
  app.ts            # createApp({ db, config }): Express app factory (no listen)
  server.ts         # entrypoint: loads config, opens DB, listens, graceful shutdown
  config.ts         # typed env parsing and validation
  errors.ts         # ERROR_STATUS (code → HTTP status), AppError, invariant()
  money.ts          # integer-cent helpers, half-up percentDiscount
  validation.ts     # strict body parsing (unknown fields rejected)
  db/
    index.ts        # openDatabase(path): busy timeout, WAL (with retry), FKs, migrations
    migrate.ts      # applies migrations/NNN_name.sql, one BEGIN IMMEDIATE tx each, race-safe
    tx.ts           # writeTransaction (BEGIN IMMEDIATE; SQLITE_BUSY → 503), readTransaction
  services/         # domain logic: products, carts, checkout, orders, coupons, reports
  routes/           # thin routers: products, carts (incl. checkout), orders, admin
migrations/         # 001 schema + constraints, 002 seed products (repo root; shared by src/ and dist/)
test/
  helpers.ts        # buildTestApp(couponOverrides): app on a fresh :memory: database
  support/          # worker-thread harness: separate connections released from a barrier
  *.test.ts
docs/API.md         # endpoint reference (keep in sync with routes)
scripts/demo.sh     # executable API walkthrough
DECISIONS.md        # design decisions (update when semantics change)
```

Keep the app factory free of side effects so tests can build isolated instances. Domain logic
lives in `src/services/`. Each service takes a `db` handle and owns its transaction via
`writeTransaction`. Route handlers stay thin: parse and validate, call the service, respond.
Throw `AppError` for client-facing failures, and add new codes to `ERROR_STATUS` and `docs/API.md`.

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
- **Required**: at least one test that runs *competing or repeated* operations. Examples: fire N
  checkouts concurrently with `Promise.all` for a product with limited stock, retry a checkout with
  the same cart, or race two checkouts that use the same coupon. Then assert the
  invariants (stock, order count, coupon redemptions), not only status codes.
- Run `npm run check` before every commit. Do not commit with type errors, a failing build or failing tests.

## Deliverables checklist

- [x] Working service with seed data/migrations and repeatable setup (`README.md`)
- [x] API documentation for every endpoint: request, response, status codes, error cases (`README.md` or OpenAPI)
- [x] Automated tests, including concurrency and retry scenarios
- [x] `DECISIONS.md`: invariants, ambiguities and chosen semantics, ≥ 5 decisions in the
      *Context / Options / Choice / Why / Consequences* format, the transaction/concurrency/idempotency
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
