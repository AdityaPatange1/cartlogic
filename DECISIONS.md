# DECISIONS

This document explains how cartlogic keeps its promises when requests are retried, overlap, or
compete: what must always be true, where each rule is enforced, which ambiguities I resolved and
how, and what I deliberately left out.

**Approximate time spent:** _TODO: 4 hours.

Contents

1. [System invariants](#1-system-invariants)
2. [Ambiguities and chosen semantics](#2-ambiguities-and-chosen-semantics)
3. [Material design decisions](#3-material-design-decisions)
4. [Transactions, concurrency and idempotency](#4-transactions-concurrency-and-idempotency)
5. [Money and rounding](#5-money-and-rounding)
6. [Error model](#6-error-model)
7. [Implemented vs deferred](#7-implemented-vs-deferred)
8. [Multiple instances and production scale](#8-multiple-instances-and-production-scale)
9. [How AI tools were used](#9-how-ai-tools-were-used)
10. [With another two hours](#10-with-another-two-hours)

---

## 1. System invariants

Each invariant is enforced in two places: the service code inside a write transaction, and a
database constraint underneath it. If the code ever got one wrong, SQLite rejects the write and the
whole transaction rolls back.

### I1. Inventory never goes negative

**Invariant:** Sold quantity never exceeds stock.

**Enforced by:** `checkout` (`src/services/checkout.ts`) re-checks every line against stock inside a
`store.write` unit of work (`BEGIN IMMEDIATE`), then calls `products.decrementInventory`, a
conditional `UPDATE … WHERE inventory >= ?` in `src/db/repositories/products.ts`, and asserts that
it applied.

**Database backstop:** `CHECK (inventory >= 0)`.

### I2. A cart produces at most one order

**Enforced by:** Checked-out carts replay or conflict instead of re-ordering. The cart's status is
flipped in the same transaction that creates the order.

**Database backstop:** `UNIQUE (orders.cart_id)`.

### I3. Retrying a checkout never creates a second order or charges stock twice

**Enforced by:** The cart is the idempotency key (see "The cart is the idempotency key for
checkout").

**Database backstop:** I2.

### I4. A coupon is redeemed at most once

**Enforced by:** `coupons.claim`, a conditional `UPDATE coupons … WHERE code = ? AND
redeemed_order_id IS NULL` (`src/db/repositories/coupons.ts`), which must report that it applied.

**Database backstop:** `UNIQUE (orders.coupon_code)` and `UNIQUE (coupons.redeemed_order_id)`.

### I5. A failed checkout never consumes a coupon

**Enforced by:** The claim happens inside the checkout transaction, so any failure rolls it back.

**Database backstop:** The transaction is atomic.

### I6. At most one coupon per milestone, and only for a reached milestone

**Enforced by:** `generateCoupon` reads the order count and inserts the coupon in one immediate
transaction (`src/services/coupons.ts`). Manual coupons have no milestone, so they can't fill or
block one.

**Database backstop:** `UNIQUE (coupons.milestone)`, and
`CHECK ((kind = 'milestone') = (milestone IS NOT NULL))`.

### I7. Money adds up

**Invariant:** `0 ≤ discount ≤ subtotal` and `total = subtotal − discount`, in integer cents.

**Enforced by:** `percentDiscount` caps the discount at the amount, and checkout asserts the
totals with a runtime `invariant()`.

**Database backstop:** `CHECK` constraints on `orders`.

### I8. An order explains itself forever

**Invariant:** Names, unit prices, quantities, line totals, coupon and percent are all on the order.

**Enforced by:** `order_items` is written once, at checkout. Order views never read current product
data.

**Database backstop:** `CHECK (line_total_cents = unit_price_cents * quantity)`.

### I9. The report reconciles, and reading it never writes

**Invariant:** Report figures match the persisted orders and coupons.

**Enforced by:** One read transaction, SELECT-only. It self-checks Σ lines = Σ subtotals and
gross − discounts = net (`src/services/reports.ts`).

**Database backstop:** None needed; the report only reads.

### I10. Every coupon code is unique

**Invariant:** No two coupons share a code, whatever their kind or letter case.

**Enforced by:** Codes are stored upper-case. `createManualCoupon` checks a custom code inside its
write transaction and answers `409 COUPON_CODE_TAKEN`; generated codes are checked before insert.

**Database backstop:** `coupons.code` is the primary key.

## 2. Ambiguities and chosen semantics

Each question below is one the brief leaves open.

### Price changes between add-to-cart and checkout

**Chosen semantics:** Checkout charges the **current** price. The cart view always shows live
prices, so what the customer last saw is what they pay. Orders snapshot the price charged.

**Why:** My product call (see "Charge the current price at checkout").

### Stock drops between add-to-cart and checkout

**Chosen semantics:** Carts don't reserve stock. Checkout re-validates and rejects the **whole**
checkout with `409 INSUFFICIENT_INVENTORY`, listing every short line. No partial fulfilment. The
cart view flags `inStock: false`.

**Why:** All-or-nothing is easier to reason about, and the client can fix quantities and retry.

### Adding a product that's already in the cart

**Chosen semantics:** `409 ITEM_ALREADY_IN_CART`. `PATCH` sets absolute quantities.

**Why:** Incrementing would make a retried add silently double the quantity.

### Which orders count toward milestones?

**Chosen semantics:** **Every** successfully placed order, including ones that used a coupon.

**Why:** The literal reading of "every nth successfully placed order".

### Several milestones reached before an admin asks

**Chosen semantics:** Only the **latest** reached milestone can be rewarded. Older unrewarded
milestones are forfeited.

**Why:** My product call (see "Coupons are admin-generated, for the latest milestone only").

### What counts as a milestone if `n` changes later?

**Chosen semantics:** Milestone = `floor(orders / n) × n` with the current `n`. A coupon already
issued for an equal or later milestone counts as rewarding it.

**Why:** Reconfiguring `n` can't mint coupons for past orders.

### Does changing `x` affect coupons already issued?

**Chosen semantics:** No. `discount_percent` is snapshotted on each coupon.

**Why:** An issued coupon is a promise.

### Who may use a coupon?

**Chosen semantics:** Anyone holding the code (a bearer coupon). One coupon per order, no stacking.

**Why:** The brief has no customer identity.

### Coupon expiry

**Chosen semantics:** None.

**Why:** Not requested. Listed as deferred.

### What the discount applies to

**Chosen semantics:** The order subtotal (the sum of line totals at current prices).

**Why:** A single, simple base. There's no tax or shipping.

### Is 100% off allowed?

**Chosen semantics:** Yes; `x` must be 1–100. A 100% coupon gives a total of 0, never negative.

**Why:** Matches "never negative", and free orders are legitimate.

### Payment

**Chosen semantics:** No payment step. A successful checkout is payment success.

**Why:** My product call (see "Redeem coupons inside the checkout transaction, with no payment
step").

### Retried checkout with a different coupon

**Chosen semantics:** `409 CART_ALREADY_CHECKED_OUT`, with the original `orderId` and `couponCode`.

**Why:** The client asked for something different from what happened, so a replay would mislead.

### Viewing a checked-out cart

**Chosen semantics:** Allowed. `status: checked_out` and `orderId` link to the order.

**Why:** A client that lost the checkout response can still find its order.

### Coupon code format and case

**Chosen semantics:** `SAVE{x}-XXXXXXXX` from an unambiguous alphabet. Input is case-insensitive.

**Why:** Easy to type and to read aloud.

### Quantity bounds

**Chosen semantics:** JSON integers from 1 to 1000 per line. Numeric strings are rejected.

**Why:** Catches typos, and keeps cent arithmetic far from overflow.

### Arbitrary coupons outside the milestone scheme

**Chosen semantics:** A separate admin endpoint, `POST /admin/coupons/manual`, issues a coupon at
any time. These coupons are `kind: manual` with no milestone. They redeem exactly like milestone
coupons (single use, never consumed by a failed checkout) and never count toward or against
milestone rewards.

**Why:** The milestone rule stays simple and untouched, and admins get a separate, explicit tool
for promotions.

### The discount on a manual coupon

**Chosen semantics:** The admin must give `discountPercent` (1–100). There's no default.

**Why:** My product call: issuing a discount should always be a deliberate choice, not an
inherited setting.

### Custom codes for manual coupons

**Chosen semantics:** Optional. A custom code is 3–32 letters, digits or hyphens, case-insensitive,
and stored upper-case. A taken code is `409 COUPON_CODE_TAKEN`. Without one, a random
`SAVE{percent}-XXXXXXXX` code is generated.

**Why:** Memorable codes like `WELCOME20` are the usual reason to issue a coupon by hand, and a
fixed code also makes retries safe.

### Manual coupons in the report

**Chosen semantics:** They're included in `coupons.generated`, `available` and `redeemed`, with a
`coupons.byKind` breakdown. Their discounts count in revenue like any other.

**Why:** The report must reconcile with `GET /admin/coupons` and with orders, both of which include
manual coupons. The breakdown keeps earned rewards distinguishable from promotions.

## 3. Material design decisions

### Decision: SQLite with synchronous, lock-first (`BEGIN IMMEDIATE`) write transactions

**Context:** Every correctness rule (stock, one order per cart, single coupon use, one coupon per
milestone) is a check-then-write. Under concurrency, a check that runs outside the write's
critical section is a race.

**Options considered:**

1. In-memory maps with a mutex. Simple, but persistence and multi-instance behaviour would be
   hand-waved, and the brief values seeing invariants held under overlap.
2. PostgreSQL with row locks (`SELECT … FOR UPDATE`) or `SERIALIZABLE`. The most production-like,
   but it needs an external service, which works against "repeatable setup, no private services".
3. SQLite (better-sqlite3) with optimistic concurrency (version columns and retries).
4. SQLite with pessimistic, lock-first transactions (`BEGIN IMMEDIATE`) and conditional updates.

**Choice:** Option 4. Every multi-row state change runs as a `store.write(...)` unit of work
(`DataStore`, backed by `writeTransaction()` in `src/db/tx.ts`), which takes SQLite's write lock
before the first read. better-sqlite3's
synchronous API means a transaction cannot be interleaved with other JavaScript in the same
process.

**Why:** It gives real ACID transactions and real constraints with zero setup. Taking the lock
first removes the classic SQLite deferred-transaction failure, where two readers both try to
upgrade to writers and one gets `SQLITE_BUSY` mid-transaction. Serialising writers is acceptable
because each checkout transaction is a handful of indexed statements, measured in microseconds.

**Consequences:** Single-writer throughput is the ceiling, which is fine at this scale and
discussed in §8. Lock waits are bounded by `busy_timeout` (5 s) and surface as a retryable
`503 SERVICE_BUSY`. Correctness does not depend on the single-threaded JS: the worker-thread tests
run separate connections against one file, with nothing but SQLite locking between them.

### Decision: The cart is the idempotency key for checkout

**Context:** A client that times out will retry the checkout. That retry must not create a second
order or decrement stock twice, and it should ideally return the original result.

**Options considered:**

1. A required `Idempotency-Key` header with a stored `(key, request fingerprint, response)` table,
   as in Stripe's API.
2. A client-generated order id (PUT `/orders/{id}`).
3. Use the cart itself: one cart produces at most one order, so a repeated checkout of the same
   cart _is_ the retry.

**Choice:** Option 3. A repeat with the same coupon (or none) returns the original order with
`200` and `Idempotent-Replayed: true`. A repeat with a different coupon gets
`409 CART_ALREADY_CHECKED_OUT`. `UNIQUE(orders.cart_id)` makes a duplicate impossible even if
the code were wrong.

**Why:** The domain already contains the natural key, so a second mechanism would add a table,
key-expiry policy and fingerprinting, and those could disagree with the cart state. Failed
attempts have no side effects, so re-evaluating them on retry is correct and needs no stored
failure response.

**Consequences:** A client must create a new cart for a new purchase, which is how carts behave
anyway. The idempotency covers checkout, not cart creation: a retried `POST /carts` creates an
extra empty cart, which is harmless. Retried adds are made safe separately by rejecting duplicate
adds. A generic `Idempotency-Key` would become valuable once other non-idempotent operations exist,
such as payments (§8).

### Decision: Charge the current price at checkout (no price locking)

**Context:** The brief asks what happens when a product's price changes after it was added to a
cart.

**Options considered:**

1. Lock the price when the item is added and honour it at checkout. Stale carts can then exploit
   old prices indefinitely.
2. Remember the price seen at add time and reject the checkout with `PRICE_CHANGED` if it moved,
   forcing re-confirmation. The customer is never surprised, but there is an extra round trip and
   more state.
3. Always charge the current price, and make the cart view always show live prices.

**Choice:** Option 3. This was a deliberate product decision on my part. It was not the AI
assistant's recommendation; it had proposed option 2 (see §9).

**Why:** The store's catalogue is the single source of truth for price, carts stay stateless with
respect to pricing, and there is no "price at add time" to keep in sync or expire. Because
`GET /carts/:id` always shows live prices, a client that views the cart right before checkout sees
exactly what will be charged. The order snapshots the price actually charged, so the order
always explains its total.

**Consequences:** A customer who checks out without re-viewing could pay a price that differs
from an earlier view. The cheapest mitigation, which I deferred, is an optional `expectedTotalCents`
in the checkout body that returns `409` on mismatch. That would be opt-in for clients and need no
schema change.

### Decision: Validate stock at add time, but never reserve it before checkout

**Context:** Overselling must be impossible, but a cart is not a purchase.

**Options considered:**

1. Reserve stock when an item is added, with a TTL and a release job.
2. No reservation. Validate at add (fail fast) and authoritatively at checkout.

**Choice:** Option 2. Adds and quantity changes above current stock fail with
`INSUFFICIENT_INVENTORY`, as an early, advisory signal. Checkout re-checks inside the write lock,
and that check is the only one that matters.

**Why:** Reservations need expiry, cleanup and a story for abandoned carts. Without them, a few
idle carts can lock up scarce items such as the 3-unit print. The brief requires no overselling,
which the checkout transaction alone guarantees.

**Consequences:** Two customers can both have the last unit in their carts, and the first to
check out wins. The loser gets a precise, actionable error, and the cart view's `inStock` flag
warns in advance.

### Decision: Redeem coupons inside the checkout transaction, with no payment step

**Context:** A coupon must not be redeemed twice, must not be lost when checkout fails, and the
brief says payment may be treated as success.

**Options considered:**

1. A fake payment gateway behind an interface. Checkout would reserve stock and the coupon
   (pending order), call the gateway, then confirm or release.
2. No payment step. Validate, claim the coupon, write the order, decrement stock and close the
   cart in one transaction.

**Choice:** Option 2. The coupon is claimed with a conditional `UPDATE … WHERE redeemed_order_id
IS NULL` in the same transaction that creates the order.

**Why:** With a single transaction, "a failed checkout never consumes a coupon" holds by
construction: there is no intermediate state to clean up. A fake gateway that always succeeds
proves nothing, and one that can fail would need a reservation state machine (pending → confirmed
or released, timeouts) that is untestable against a real provider in this timebox.

**Consequences:** No pending or failed order states exist. §8 describes how a real payment
provider would change this: reserve stock and coupon, authorise outside the DB transaction, then
confirm or release with an idempotency key toward the provider.

### Decision: Coupons are admin-generated, for the latest milestone only, snapshotting x

**Context:** "Every nth order makes a coupon available", generated when an administrator asks, and
only if the milestone hasn't been rewarded.

**Options considered:**

1. Auto-generate a coupon inside the nth checkout.
2. Admin request generates one coupon for the oldest unrewarded milestone (drain a backlog).
3. Admin request generates all owed coupons.
4. Admin request generates a coupon only for the latest reached milestone. Older ones are forfeited.

**Choice:** Option 4. This was my product decision; the assistant had suggested option 2.
Generation reads the order count and inserts inside one immediate transaction.
`UNIQUE(milestone)` makes duplicates impossible. The coupon stores its `discount_percent`.

**Why:** The brief makes generation an explicit admin act, so option 1 contradicts it. Option 4
treats the reward as "available now if earned and not yet claimed", which keeps the rule simple:
at most one coupon is ever pending for the current milestone. Snapshotting `x` means changing
`COUPON_DISCOUNT_PERCENT` never alters an issued coupon. Milestones are derived from
`COUNT(orders)` rather than stored, so they always agree with the orders themselves.

**Consequences:** If admins wait too long, earlier milestones are lost by design. The report's
`rewards` block (`eligibleForGeneration`, `ordersUntilNextMilestone`) makes eligibility visible
without mutating anything.

### Decision: Manual coupons share the coupons table, distinguished by kind

**Context:** Admins need to issue coupons regardless of milestones, alongside the existing
milestone endpoint. The original schema required every coupon to have a milestone.

**Options considered:**

1. Reuse `POST /admin/coupons` with a flag that bypasses the milestone rule.
2. A separate `manual_coupons` table.
3. One `coupons` table with a `kind` column and a nullable `milestone`, plus a separate endpoint.

**Choice:** Option 3. Migration `003_manual_coupons.sql` rebuilds `coupons` with
`kind IN ('milestone', 'manual')` and `CHECK ((kind = 'milestone') = (milestone IS NOT NULL))`.
`POST /admin/coupons/manual` creates manual coupons.

**Why:**

- A flag on the existing endpoint would mix two different rules behind one URL, and make the
  milestone endpoint's errors harder to reason about.
- A second table would force checkout, code uniqueness and the report to look in two places.
- With one table, redemption, single-use claiming and the report work unchanged. The milestone
  query (`milestone >= n`) ignores NULLs, so manual coupons can't affect rewards.

**Consequences:**

- SQLite can't relax `NOT NULL` in place, so the migration rebuilds the table. That requires
  foreign-key enforcement to be off, which can only be changed outside a transaction. The migration
  runner now switches it off around migrations and rejects any migration that leaves
  `PRAGMA foreign_key_check` dirty. An upgrade test proves existing coupons and the orders that
  redeemed them survive.
- The API's `Coupon` gained `kind`, and `milestone` became nullable. That's a breaking change for a
  client that assumed a number. Acceptable before a first release; afterwards it would need
  versioning.
- Creating a manual coupon _without_ a custom code isn't idempotent: a retry makes a second coupon.
  Clients that may retry should send a code (see deferred items).

### Decision: Strict request validation, including rejecting unknown fields

**Context:** Invalid products or quantities must not silently enter a cart, and errors must be
useful.

**Options considered:** Lenient parsing (coerce `"2"` to 2, ignore unknown keys), or strict
parsing, either hand-written or with a schema library.

**Choice:** Strict parsing. Bodies are `z.strictObject` schemas (`src/api/requests.ts`), and
`parseBody` (`src/validation.ts`) maps the first Zod issue to the API's `VALIDATION_ERROR`
contract (`details.field`, `unknownFields`, `allowedFields`, and every issue in `details.issues`).
Quantities must be JSON integers from 1 to 1000. Unknown fields are rejected by name.

**Why:** Ignoring unknown fields hides real mistakes. `{"coupon": "SAVE10-…"}` would otherwise
check out at full price without any error. The first version was a small hand-written parser,
because three endpoints didn't justify a dependency. It was replaced by Zod once an OpenAPI
specification was required, so the same schema validates and documents each body (next decision).
The error contract did not change: the existing tests passed unmodified across the swap.

**Consequences:** Clients must send exact shapes, and the spec says so (`additionalProperties: false`).

### Decision: Schema-first API contract (Zod → OpenAPI 3.1), enforced by tests

**Context:** The API needs a proper OpenAPI specification. A specification that is written
separately from the code drifts, and a stale spec is worse than none because clients trust it.

**Options considered:**

1. Hand-write `openapi.yaml` and serve it. This is simple, but nothing ties it to the code.
2. Generate the spec from JSDoc comments (`swagger-jsdoc`). Comments drift just like YAML, and
   types are restated in prose.
3. Adopt a schema-driven framework (Fastify + TypeBox, tsoa, NestJS). Strong, but it means
   rewriting the HTTP layer for a documentation concern.
4. Define requests and responses once as Zod schemas, generate the spec with
   `@asteasolutions/zod-to-openapi`, and keep Express.

**Choice:** Option 4.

- `src/api/requests.ts` and `src/api/responses.ts` hold the schemas, and `src/api/openapi.ts`
  registers all 15 operations (operationIds, tags, parameters, bodies, success and error responses,
  checkout's `Location`/`Idempotent-Replayed` headers, `Retry-After` on 503).
- The document is served at `GET /openapi.json`, with Swagger UI at `/docs`, and committed as
  `docs/openapi.json` (`npm run openapi`).

**Why:** One definition feeds three consumers. Request schemas validate input at runtime.
Response schemas _are_ the service return types (`z.infer`), so the compiler rejects drift. Both
generate the spec. Four further guards keep the documentation honest:

- _Error codes:_ each operation lists its codes, and a helper groups them by the HTTP status each
  code maps to, so a code can never be documented under the wrong status.
  `Record<ErrorCode, …>` forces every code to have a description and an example.
- _Runtime contract checks:_ `src/api/contract.ts` checks every JSON response in the test suite
  against its operation: documented status, strict schema match, and documented error code. All
  existing tests became contract tests with no edits, and dedicated tests prove the checker
  catches each kind of violation.
- _Spec validity:_ the document is validated against the official OpenAPI 3.1 JSON Schema
  (`@seriousme/openapi-schema-validator`).
- _Staleness:_ a test fails if the committed `docs/openapi.json` is stale, or if any documented
  operation isn't routed.

**Consequences:**

- Adding or changing an endpoint means updating its schemas and its registration, or tests fail.
  That is the point.
- Response objects are strict, so adding a response field is a deliberate spec change.
- Two cross-field rules can't be expressed in JSON Schema and stay in prose: "at least one of
  `priceCents`/`inventory`" (approximated with `minProperties: 1`), and replay semantics.
- Contract checking runs only in tests. Production does not pay for response validation.
- Swagger UI adds a runtime dependency. Its bundled analytics install script (`@scarf/scarf`) is
  denied in `package.json`.

### Decision: Layered architecture with a repository-based data store

**Context:** The first implementation had services issuing SQL directly. That mixed business
rules with storage details, made the services depend on the SQLite driver, and meant a reviewer
had to read SQL to follow a business rule. Keeping persistence behind its own layer also
contains the cost of the Postgres move discussed in §8.

**Options considered:**

1. Keep SQL in the services. Fewest files, but business rules and storage stay entangled.
2. Adopt an ORM (Prisma, TypeORM) or query builder (Drizzle, Kysely). Typed queries, but it adds a
   dependency and abstractions on top of a very small schema. Most ORMs are async, which conflicts
   with better-sqlite3's synchronous transactions, and those transactions are what make the
   concurrency story simple.
3. Use hand-written repositories over the driver, behind a `DataStore` interface that also owns
   the transaction boundaries (a unit of work).

**Choice:** Option 3. The layers are routes → services → `DataStore` (`src/db/store.ts`) →
repositories (`src/db/repositories/*.ts`) → better-sqlite3.

- Repositories hold all SQL as statements prepared once, and return typed camelCase domain
  models (`src/models/`, see the next decision), never rows.
- The race-critical writes are explicit repository operations that report whether they applied:
  `products.decrementInventory` and `coupons.claim`.
- Services decide _what_ must be atomic (`store.write(() => …)`, `store.read(() => …)`) and
  contain the business rules, but no SQL and no driver types.
- The driver layer raises its own `DatabaseBusyError`. The HTTP layer maps it to
  `503 SERVICE_BUSY`, so `src/db` doesn't depend on the API's error model.
- `test/architecture.test.ts` enforces the rules: SQL only in `src/db`, services import only
  the `DataStore` _type_ from `src/db`, routes import only the `DataStore` type, and `src/db`
  imports nothing from the layers above it.

**Why:** Each business rule now reads as domain code. Checkout reads as "check stock, price,
apply coupon, insert order, take stock, claim coupon, close cart". The guarantees still live
where they must, in one transaction plus conditional writes plus constraints. Repositories can be
tested on their own (`test/repositories.test.ts`), and the layering is checked by a test rather
than by convention.

**Consequences:**

- There are more files, and simple reads go through one extra hop.
- The `DataStore` interface is synchronous because the current driver is. A Postgres
  implementation (§8) would need an async interface, and `store.write` would become an async
  unit of work. That changes service signatures, but not the business rules or the repository
  boundaries.
- Transaction scope is still decided in the service layer. That's deliberate, because atomicity
  is a business requirement here, not a storage detail.

### Decision: Documented domain models, one per file, separate from API views and table rows

**Context:** The same concepts (product, cart, order, coupon) appear in three forms: database rows
(snake_case columns), API responses (versioned by the OpenAPI contract), and the values the
services reason about. The domain form originally lived in one `records.ts` beside the
repositories, with short comments. The invariants that matter most (stock, single-use coupons,
order snapshots, totals) were documented in DECISIONS.md and the schema, but not where a developer
meets the type.

**Options considered:**

1. Reuse the API response types (`z.infer` of the OpenAPI schemas) as the domain types.
2. Reuse the row shapes, as an ORM would generate them.
3. Keep a separate set of domain models in their own folder, one per file, each documenting its
   lifecycle and invariants.

**Choice:** Option 3. `src/models/` holds Product, Cart (with its `CartStatus` lifecycle),
CartLine, Order, OrderItem, Coupon, and the report read models ProductSales, OrderTotals and
CouponCounts. There is one model per file, plus an `index.ts` that maps how they relate.

- **Documentation:** each model documents its purpose, lifecycle and state transitions, every
  field (meaning, units, constraints), the invariants it takes part in (I1–I8), where each is
  enforced (service logic, conditional repository write, or schema constraint), its
  relationships, and its persistence table.
- **Type-only:** models are pure data contracts with no behaviour. Repositories return them,
  services operate on them, and services map them to API views (`ProductView`, `CartView`, …).
- **Enforced rules:** the architecture test requires models to be a type-only leaf, with exactly
  one exported interface per file, no runtime code, no imports from other layers, and type-only
  imports everywhere else.

**Why:**

- Option 1 would tie internal logic to the public contract, so every API change would ripple into
  the services, and internal fields could leak into responses.
- Option 2 would leak storage naming and structure (an order's items live in a separate table)
  into business code.
- Separate models let each layer change independently, and the mapping points are few and
  explicit (repository row → model, service model → view).
- Putting the invariant documentation on the types puts it where it's needed when changing code.

**Consequences:**

- There are three representations of each concept, with small mapping functions between them,
  which is accepted in exchange for independence.
- The API's product type was renamed `ProductView` to free the domain name. The OpenAPI component
  is still `Product`.
- Comments can drift from behaviour. They reference the enforcing code and constraints by name
  so drift is easy to spot in review.

### Decision: JSDoc on every element, enforced by oxlint with eslint-plugin-jsdoc

**Context:** The code needed proper JSDoc throughout, especially the service layer, where the
business rules live. Comments that no tool checks go missing on new code and drift on old code.

**Options considered:**

1. Write JSDoc by convention only.
2. Use ESLint with typescript-eslint and eslint-plugin-jsdoc, the usual setup.
3. Write a custom presence check as a test, using a TypeScript parser.
4. Use oxlint (which parses TypeScript natively) with its built-in JSDoc rules, and load
   eslint-plugin-jsdoc through oxlint's `jsPlugins` for the rules oxlint lacks.

**Choice:** Option 4.

- `npm run lint` runs JSDoc rules only (oxlint's correctness category is off, so this is not a
  style overhaul).
- **Presence:** `require-jsdoc` covers every function, arrow assigned to a variable, class,
  method, class property, interface and interface member, type alias, exported constant, and
  function-valued property of a returned object.
- **Quality:** descriptions are required, `@param` names must match the signature (with
  hyphens), `@returns` and `@throws` need descriptions, and JSDoc types are banned (TypeScript
  provides them).
- The lint is part of `npm run check`.

**Why:**

- Option 2 doesn't work here. TypeScript 7's npm package no longer exposes the compiler API that
  typescript-eslint parses with, so ESLint can't read this project.
- Option 3 would mean maintaining a bespoke parser and rules.
- oxlint is fast, parses TypeScript itself, and runs the standard eslint-plugin-jsdoc rules, so the
  conventions are the community's rather than invented. I verified the lint fails on a planted
  undocumented function and on a misnamed `@param`.

**Consequences:**

- eslint-plugin-jsdoc depends on `@typescript-eslint/utils`, whose peer range is
  `typescript < 6.1`, so `npm install` prints `ERESOLVE overriding peer dependency` warnings and
  `npm ls` marks `typescript` as invalid. The rules in use run on oxlint's AST and never call the
  TypeScript API. The warnings will disappear when typescript-eslint supports TypeScript 7.
- oxlint's `jsPlugins` support is still young. If it regresses, the fallback is option 3.
- Test files (`*.test.ts`) aren't linted. Their `describe`/`it` names already document intent.
- Comments can still be _wrong_ while present. Review catches that, and the agent guides require
  updating JSDoc in the same commit as behaviour.

### Decision: Database constraints as a second line of defence

**Context:** The service logic is the primary guard, but a guard that only exists in application
code fails silently when that code has a bug.

**Choice:** `CHECK`, `UNIQUE` and `FOREIGN KEY` constraints encode I1, I2, I4, I6, I7 and I8 (see
`migrations/001_initial_schema.sql`). `test/schema.test.ts` proves that violating writes are
rejected, and runtime `invariant()` calls turn "this can't happen" into a rolled-back 500 rather
than silent corruption.

**Consequences:** Schema changes require migrations, which are append-only. Constraint violations
surface as 500s, which is correct because they indicate bugs, not client errors.

## 4. Transactions, concurrency and idempotency

**Write path.** Each state-changing operation is one `BEGIN IMMEDIATE` transaction, with these steps
inside it:

**Add, update or remove a cart item:** cart open? → product exists? → quantity ≤ stock? → write
the line → touch the cart.

**Checkout:** cart exists → replay or conflict if already checked out → not empty → stock covers
every line → coupon exists and is unused → compute totals → insert the order and its line snapshot
→ conditional stock decrements → conditional coupon claim → close the cart.

**Coupon generation:** count orders → latest milestone → already rewarded? → insert the coupon.

**Manual coupon:** custom code free? (or generate an unused one) → insert the coupon.

**Admin product update:** product exists → update.

Because the write lock is taken before the first read, every check is done against state that
cannot change until commit. Conditional updates (`WHERE inventory >= ?`,
`WHERE redeemed_order_id IS NULL`) plus constraints give a second, independent guarantee. Any
error (validation, conflict, invariant breach or bug) throws, and better-sqlite3 rolls back.

**Read path.** The report runs in a read transaction. Under WAL this gives one consistent snapshot
that never blocks or is blocked by writers. Single-row reads (`GET /carts/:id`, `/orders/:id`)
need no transaction.

**WAL and busy handling.** WAL mode lets readers proceed during writes. `busy_timeout = 5000` makes
writers queue for the lock. If the wait expires, the client gets `503 SERVICE_BUSY` with
`Retry-After: 1`, and retrying is safe because of the idempotency rules below.

**Idempotency, operation by operation.**

**`POST /carts/:id/checkout`:** With the same coupon, the original order is replayed (`200`,
`Idempotent-Replayed: true`). With a different coupon, `409`. After a failure, the retry is
evaluated from scratch.

**`POST /carts/:id/items`:** A duplicate add is `409 ITEM_ALREADY_IN_CART` (with the current
quantity). It never doubles.

**`PATCH /carts/:id/items/:pid`:** Sets an absolute quantity, so it's naturally idempotent.

**`DELETE /carts/:id/items/:pid`:** A second call returns `404 CART_ITEM_NOT_FOUND`. The state is
the same either way.

**`POST /admin/coupons`:** A second call returns `409 MILESTONE_ALREADY_REWARDED` with the existing
code.

**`POST /admin/coupons/manual`:** With a custom code, a second call returns `409 COUPON_CODE_TAKEN`
and creates nothing. Without one, every call creates a new coupon.

**`GET /admin/report`:** Read-only. A test asserts `total_changes()` is unchanged.

**How this is tested** (`test/concurrency.test.ts`):

- _HTTP overlap:_ 10 simultaneous checkouts for 3 units (exactly 3 orders, stock 0), the same
  checkout fired 8× (1 order, 7 replays, stock decremented once), 6 carts racing for one coupon
  (1 winner, the other 5 carts untouched and still open), and 6 concurrent coupon generations
  (1 coupon).
- _Separate connections:_ worker threads, each with its own SQLite connection to a shared file,
  released together from a `SharedArrayBuffer` barrier. They repeat the oversell, coupon race,
  duplicate checkout and coupon generation scenarios, plus concurrent first-time startup. Nothing
  in JavaScript serialises them; only the database does.
- _Lock timeout:_ another connection holds the write lock, checkout returns `503 SERVICE_BUSY`, and
  the retry succeeds after release.

These tests found two real bugs. Concurrent instances could both try to apply the same migration,
and `PRAGMA journal_mode = WAL` on a brand-new file can fail with `SQLITE_BUSY` without going
through the busy handler. Both are fixed in `src/db/` (commit `fix(db): make startup safe…`). I
ran the suite 20 times consecutively with no failures.

## 5. Money and rounding

- All amounts are **integer cents** in `INTEGER` columns and JavaScript safe integers. No floats
  are ever used for money. Helpers in `src/money.ts` reject non-integer, negative or overflowing
  inputs with a `RangeError` rather than producing a wrong number.
- `lineTotal = unitPriceCents × quantity`. `subtotal = Σ lineTotal`.
- `discount = round_half_up(subtotal × percent / 100)`, computed as
  `floor((subtotal × percent + 50) / 100)` in exact integer arithmetic, then capped at
  `subtotal`. `total = subtotal − discount`, so `0 ≤ total ≤ subtotal` always holds.
- The discount applies once, to the order subtotal, not per line. This keeps the result
  deterministic and gives a single rounding step. The order stores subtotal, percent, discount and
  total, so its arithmetic can be re-verified later. `CHECK (total_cents = subtotal_cents - discount_cents)`
  guarantees it.
- Half-up is the conventional commercial rounding rule, and at most half a cent is in play per
  order. Example: 25% of 9999 = 2499.75, so the discount is 2500 and the total 7499.
- Single currency (USD). The response carries `currency` so adding currencies later is not a
  breaking change.

## 6. Error model

- One envelope everywhere: `{ "error": { "code", "message", "details"? } }`, including routing
  errors (`NOT_FOUND`), malformed JSON (`INVALID_JSON`) and unexpected failures (`INTERNAL_ERROR`,
  with internals logged but never leaked).
- **Each code maps to exactly one HTTP status** (`ERROR_STATUS` in `src/errors.ts`), so codes and
  statuses cannot drift apart.
- Status families: `400` the request is malformed, `404` a referenced thing doesn't exist, `409`
  the request is valid but conflicts with current state (stock, coupon used, cart closed,
  milestone), `422` the request is well-formed but cannot be processed as given (empty cart,
  unknown coupon), `503` transient lock contention (retryable).
- Codes are specific enough to act on without parsing messages. For example,
  `COUPON_NOT_FOUND` (fix the code) and `COUPON_ALREADY_REDEEMED` (drop the coupon) need different
  client actions, as do `MILESTONE_NOT_REACHED` and `MILESTONE_ALREADY_REWARDED`.
- `details` carries machine-readable context: every short line on `INSUFFICIENT_INVENTORY`, the
  existing `orderId` on `CART_ALREADY_CHECKED_OUT`, progress counters on milestone errors, and
  `field` on validation errors.
- Checkout validation has a fixed precedence (cart → empty → stock → coupon), documented in
  `docs/API.md` and the OpenAPI operation, so errors are deterministic.
- In the OpenAPI document, `ErrorCode` is an enum generated from the same `ERROR_STATUS` table, and
  every operation lists exactly the codes it can return, each with an example. The contract
  checker fails any test whose response uses an undocumented code.

The full catalogue is in [`docs/API.md`](./docs/API.md#error-format) and
[`docs/openapi.json`](./docs/openapi.json).

## 7. Implemented vs deferred

### Implemented

- Products with seed data: six products, one with 3 units.
- Carts: create, view with live prices and totals, add, change quantity, remove. Strict
  validation.
- Atomic, idempotent checkout with an optional coupon. Order line snapshots.
- Admin: coupon generation, coupon list, order list, product price/stock update, sales report.
- Database constraints for every core invariant. Concurrency-safe migrations.
- Layered architecture: routes → services → `DataStore` → repositories → driver. No SQL in
  services, enforced by an architecture test.
- Domain models in `src/models/`, one per file, each documenting its lifecycle, fields and
  invariants. They are type-only, which the architecture test also enforces.
- JSDoc on every element of `src/`, `scripts/` and the test helpers, enforced by `npm run lint`.
- Repository-wide formatting with Prettier's default config, enforced by `npm run format:check`
  in `npm run check`.
- 118 tests: unit (money), schema constraints, repositories, per-feature HTTP tests, report
  reconciliation, concurrency and retry (HTTP and multi-connection), lock contention, OpenAPI
  (spec validity, staleness, routing, and contract-checker behaviour), and architecture rules.
  Every HTTP response in the suite is also checked against the OpenAPI contract.
- OpenAPI 3.1 specification generated from the Zod schemas: served at `/openapi.json` with
  Swagger UI at `/docs`, and committed as `docs/openapi.json`.
- Manual coupons (`POST /admin/coupons/manual`): any percent, optional custom code, independent
  of milestones, and broken out by kind in the report.
- API guide (`docs/API.md`) and an executable walkthrough (`scripts/demo.sh`).

### Deliberately deferred

#### Authentication and authorisation for `/admin`

**Why it's safe to defer:** Out of scope per the brief.

**What it would take:** Auth middleware on the `/admin` router, which is already the boundary.

#### Customer identity, and coupons bound to a customer

**Why it's safe to defer:** The brief has no users, so coupons are bearer codes.

#### Opt-in price guard (`expectedTotalCents` → `409 PRICE_CHANGED`)

**Why it's safe to defer:** See "Charge the current price at checkout".

**What it would take:** An optional checkout field. Additive and non-breaking.

#### Inventory reservations, and cart expiry and cleanup

**Why it's safe to defer:** See "Validate stock at add time, but never reserve it before checkout".

#### Payments, pending and failed order states, cancellations and refunds

**What it would take:** Refunds would need report adjustments and stock restoration. See §8 for the
payment flow.

#### Multi-use promo codes, usage limits and expiry for manual coupons

**Why it's safe to defer:** Every coupon is single-use today, which keeps one rule for redemption.

**What it would take:** A `max_redemptions` count and a redemptions table, replacing the single
`redeemed_order_id`, plus `expires_at` checked at checkout.

#### Idempotent manual coupon creation without a custom code

**What it would take:** An `Idempotency-Key` header stored with the created coupon. Today, clients
that may retry should send a custom code.

#### Coupon expiry, stacking and minimum order value

**Why it's safe to defer:** Not requested.

#### A generic `Idempotency-Key` for every POST

**Why it's safe to defer:** The cart covers checkout, and a duplicate `POST /carts` only creates an
empty cart.

#### Pagination for admin lists

**Why it's safe to defer:** Fine at exercise scale.

#### Generated API clients and SDKs

**What it would take:** A tooling step on top of the OpenAPI document (for example
`openapi-typescript`).

#### Response validation in production

**Why it's safe to defer:** Contract checks run in tests. In production they'd add latency to catch
bugs the tests already catch.

#### Observability (structured logs, metrics, tracing) and rate limiting

**What it would take:** Standard production hardening.

#### Tax, shipping and multiple currencies

**Why it's safe to defer:** Not in scope. Responses already carry `currency`.

## 8. Multiple instances and production scale

**Where the change lands.** All SQL sits in `src/db/repositories`, so a Postgres move means
rewriting those five repositories and `createDataStore`, plus making the `DataStore` interface
async (see the layered-architecture decision). The business rules in `src/services` keep their
shape.

**What already holds with several instances today.** Everything correctness-related lives in the
database transaction, not in process memory. Several app processes on **one host** sharing the
SQLite file are safe: the worker-thread tests run exactly that shape. Migrations are safe to run
concurrently at startup.

**What breaks or doesn't scale.** SQLite WAL needs shared memory, so all instances must share one
host's filesystem. Network filesystems are unsafe. There is also exactly one writer at a time.
Beyond a single host I would move to PostgreSQL, designed like this:

### PostgreSQL: stock

**PostgreSQL design:** `UPDATE products SET inventory = inventory - $q WHERE id = $id AND inventory

> = $q RETURNING inventory`, which is atomic per row with no explicit lock. For multi-line carts,
update rows in a fixed order (by `product_id`) to avoid deadlocks. `CHECK (inventory >= 0)` stays.

### PostgreSQL: one order per cart

**PostgreSQL design:** `UNIQUE (cart_id)` plus `SELECT … FOR UPDATE` on the cart row, so concurrent
checkouts queue on that cart only rather than on the whole database.

### PostgreSQL: coupon claim

**PostgreSQL design:** The same conditional `UPDATE … WHERE redeemed_order_id IS NULL RETURNING`,
plus the unique constraints.

### PostgreSQL: coupon generation

**PostgreSQL design:** `UNIQUE (milestone)` plus either a transaction-scoped advisory lock or
`INSERT … ON CONFLICT DO NOTHING`. The count is read in the same transaction.

### PostgreSQL: order numbering

**PostgreSQL design:** Sequences have gaps on rollback, so milestones would keep being derived from
`COUNT(*)` of placed orders (as today), or from a counter row updated in the checkout transaction.

### PostgreSQL: reports

**PostgreSQL design:** A `REPEATABLE READ` snapshot. At scale, incrementally maintained aggregates
or a read replica.

### PostgreSQL: contention

**PostgreSQL design:** Row-level locks mean checkouts for different products no longer queue behind
each other. Hot products still serialise, which is correct.

### With a real payment provider

The single transaction splits into a short saga:

1. In one transaction, create a `pending` order, decrement stock, claim the coupon, and write an
   outbox row.
2. Authorise payment **outside** any database transaction, with an idempotency key for the
   provider derived from the order id.
3. Mark the order `placed`. Or mark it `failed` and, in the same transaction, release the stock and
   unclaim the coupon.

A sweeper expires stale `pending` orders, and reports count only `placed` orders. A
client-supplied `Idempotency-Key` would then also cover retries that span the payment call.

### Operations

Per-instance health checks already verify the database. I'd add metrics for
lock-wait time, `SERVICE_BUSY` rate, checkout latency, and checkout failures by code.

## 9. How AI tools were used

I used Claude Code (an agentic coding assistant) throughout: for scaffolding, for drafting
services, tests and documentation, and as a sparring partner on semantics. I reviewed every
change, ran the tests and the live server, and made the product decisions. Commits were made in
small steps so the history shows how the solution developed.

Where I corrected, rejected or redirected the AI's output:

- **Product semantics, recommendations overruled.** Before implementation, the assistant laid out
  options for the open questions with its recommendations. I rejected two of them. For price
  drift it recommended reject-and-re-confirm (`PRICE_CHANGED`); I chose to charge the current price
  (see "Charge the current price at checkout"). For the coupon backlog it recommended one coupon per request for the oldest
  unrewarded milestone; I chose latest-milestone-only, with older milestones forfeited (see "Coupons are admin-generated, for the latest milestone only").
  I accepted its recommendations to have no payment step and to count every order toward
  milestones. Later, for manual coupons, it recommended letting the discount default to the
  configured x; I chose to require an explicit percentage, and accepted its suggestion of optional
  custom codes.
- **Stack redirected.** The first scaffold was plain JavaScript on the locally installed Node
  26.8.2. I redirected it to TypeScript (strict) and to the Node LTS line. 26.8.2 predated Node
  26's LTS promotion, so the project now targets 26.14.0 "Lithium" (`.nvmrc`, `engines`).
- **Architecture redirected.** The assistant's first implementation had services issuing SQL
  directly through the driver. I required a separate database layer with no queries in the
  service layer. That produced the repository-based `DataStore`, a driver-level
  `DatabaseBusyError` in place of HTTP errors inside `src/db`, and an architecture test so the
  rule can't erode (see the layered-architecture decision).
- **Commit hygiene.** I required every commit to be authored as me, with no AI co-author trailers.
- **Bugs that the tests caught in AI-written code.** The migration runner's first version
  checked applied migrations outside a lock, so concurrent instances would race. The
  multi-connection startup test exposed this, along with an `SQLITE_BUSY` from switching a new
  file to WAL that bypasses the busy handler. Separately, one AI-written coupon test miscounted
  orders (3 + 2 = 5 doesn't reach milestone 6), so no coupon was generated and the checkout
  quietly ran at full price. The test failed on the total, but the cause was in the setup, not
  the service. The fix corrected the setup and added an assertion that the coupon was actually
  generated. The lesson I took: generated tests need assertions on their own preconditions, not
  just on the final outcome.

## 10. With another two hours

1. **Randomised concurrency testing.** A property-based test (for example `fast-check`) that
   generates interleavings of add, update, checkout, coupon and price-change operations across
   worker connections, then asserts invariants I1–I10 and report reconciliation after each run.
   This catches classes of race that hand-written scenarios miss.
2. **Price guard.** Add the optional `expectedTotalCents` on checkout to close the main UX gap in
   "Charge the current price at checkout".
3. **Load and lock behaviour.** Run a short `autocannon` test of checkout under contention to
   measure lock wait times and the `SERVICE_BUSY` rate at the 5 s busy timeout, and decide whether
   the timeout or the transaction scope needs tuning.
4. **Contract tests from the spec's examples.** Replay every documented example request against
   a fresh app, so the examples themselves are verified, not just the schemas.
5. **Postgres adapter spike.** Port the checkout transaction to PostgreSQL with
   `RETURNING`-based conditional updates, and run the same concurrency suite against it.
