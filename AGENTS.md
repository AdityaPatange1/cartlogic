# AGENTS.md

Instructions for AI coding agents (Codex, Copilot, Cursor, Claude, and others) working on this
repository. [`CLAUDE.md`](./CLAUDE.md) has the full project context. The original brief is in
[`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md).

## What this is

A TypeScript (Node.js 26 LTS) Express + SQLite backend for ecommerce checkout with an "every *n*th order earns an *x*%
coupon" reward. The evaluation focuses on **correctness under retries and concurrency**, not CRUD
volume.

## Setup and commands

```bash
npm install
npm run dev            # hot-reloading dev server running src/*.ts directly, http://localhost:3000
npm run typecheck      # tsc --noEmit
npm run build          # compile src/ → dist/
npm start              # run dist/server.js
npm test               # vitest run
npm run check          # typecheck + build + test (must pass before every commit)
```

Use Node.js 26 LTS (`nvm use` reads `.nvmrc`). Config is read from env vars (`PORT`, `DATABASE_PATH`, `COUPON_NTH_ORDER`, `COUPON_DISCOUNT_PERCENT`).
See `.env.example`.

## Code map

- `src/app.ts`: `createApp({ db, config })`, the Express factory. No side effects, no `listen`.
- `src/server.ts`: process entrypoint.
- `src/config.ts`: typed env parsing.
- `src/db/`: `openDatabase()`, the race-safe migration runner, and `writeTransaction`/`readTransaction`.
- `src/services/`: domain logic (products, carts, checkout, orders, coupons, reports). Thin routers live in `src/routes/`.
- `src/errors.ts`: error codes → HTTP status. `src/money.ts`: integer-cent math. `src/validation.ts`: strict body parsing.
- `migrations/`: `NNN_name.sql` files (repo root, shared by `src/` and `dist/`).
- `test/`: Vitest + Supertest. `buildTestApp()` gives an isolated in-memory database.
  `test/support/` runs tasks in worker threads with separate connections for real contention tests.
- `docs/API.md`, `DECISIONS.md`, `scripts/demo.sh`: keep these in sync with behaviour changes.

## Chosen semantics

See `CLAUDE.md` → "Chosen semantics" and `DECISIONS.md`. In short: charge the current price at
checkout, no stock reservation, duplicate adds are 409, the cart is the checkout idempotency key,
there is no payment step, every order counts toward milestones, and only the latest milestone can
be rewarded.

## Rules

0. **TypeScript, strict.** Import relative modules with `.ts` extensions, use `import type` for
   types, and use only erasable syntax (no `enum`, `namespace` or parameter properties). No `any`.
1. **Money is integer minor units (cents).** No floating-point arithmetic on money.
2. **Multi-row state changes run in one immediate transaction** (`db.transaction(fn).immediate()`).
   Re-validate stock and coupon state inside the transaction. Prefer conditional `UPDATE ... WHERE`
   plus unique/check constraints over read-then-write.
3. **Checkout is idempotent with the cart as the key.** A repeat of a checked-out cart with the
   same coupon replays the original order (200). A different coupon is `409 CART_ALREADY_CHECKED_OUT`.
4. **Never oversell, never create a second order per cart, and never redeem a coupon twice or lose
   one to a failed checkout.**
5. **Orders snapshot line items** (name, unit price, quantity, totals) so they stay explainable
   after product changes.
6. **Errors** use `{ "error": { "code", "message", "details"? } }` with stable codes and correct
   HTTP statuses.
7. **Admin endpoints** are under `/admin/*`. Reports must be read-only and reconcile with stored data.
8. **Migrations are append-only.** Add a new numbered file and never modify an applied one.
9. **Tests must include concurrent or repeated operations** (for example `Promise.all` checkouts,
   retried idempotent requests, coupon races) and assert invariants, not just status codes.
10. Record design choices, ambiguities and deferrals in `DECISIONS.md`. Keep the README API docs in
    sync with the routes.

## Git

- Commit to `main` in small Conventional Commit increments (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Author and committer must be `Aditya Patange <contact.adityapatange@gmail.com>`.
- **Do not add `Co-Authored-By` trailers or any AI-tool attribution** in commits, PRs or files.
- Do not push unless explicitly asked.
