# AGENTS.md

Instructions for AI coding agents (Codex, Copilot, Cursor, Claude, and others) working on this
repository. [`CLAUDE.md`](./CLAUDE.md) has the full project context. The original brief is in
[`PROBLEM_STATEMENT.md`](./PROBLEM_STATEMENT.md).

## What this is

A Node.js/Express + SQLite backend for ecommerce checkout with an "every *n*th order earns an *x*%
coupon" reward. The evaluation focuses on **correctness under retries and concurrency**, not CRUD
volume.

## Setup and commands

```bash
npm install
npm run dev            # hot-reloading dev server (node --watch), http://localhost:3000
npm start              # production-style start
npm test               # vitest run (must pass before every commit)
npm run test:coverage
```

Config is read from env vars (`PORT`, `DATABASE_PATH`, `COUPON_NTH_ORDER`, `COUPON_DISCOUNT_PERCENT`).
See `.env.example`.

## Code map

- `src/app.js`: `createApp({ db, config })`, the Express factory. No side effects, no `listen`.
- `src/server.js`: process entrypoint.
- `src/config.js`: env parsing.
- `src/db/`: `openDatabase()`, migration runner, and `migrations/NNN_name.sql`.
- `test/`: Vitest + Supertest. `buildTestApp()` gives an isolated in-memory database.

## Rules

1. **Money is integer minor units (cents).** No floating-point arithmetic on money.
2. **Multi-row state changes run in one immediate transaction** (`db.transaction(fn).immediate()`).
   Re-validate stock and coupon state inside the transaction. Prefer conditional `UPDATE ... WHERE`
   plus unique/check constraints over read-then-write.
3. **Checkout is idempotent** via an idempotency key stored atomically with the order. The same key
   with a different payload is a conflict.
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
