# cartlogic HTTP API

Base URL: `http://localhost:3000` by default. All request and response bodies are JSON.

> **Machine-readable specification:** [`openapi.json`](./openapi.json) (OpenAPI 3.1), also served
> at `GET /openapi.json`, with interactive Swagger UI at `GET /docs`. The spec is generated from
> the code's Zod schemas and every response in the test suite is checked against it. If this
> guide and the spec ever disagree, the spec wins. This guide adds the narrative: semantics,
> retries and reconciliation.

- **Money** is always an integer number of minor units (cents) in fields ending in `Cents`.
  The single currency is reported as `"currency": "USD"`.
- **IDs**: products use readable slugs (`classic-tee`). Carts and orders use UUIDs. Coupon codes
  look like `SAVE10-ZSSZY7WF`.
- **Unknown fields are rejected.** Every endpoint that takes a body returns `400 VALIDATION_ERROR`
  for fields it does not recognise. For example, `{"coupon": "..."}` instead of
  `{"couponCode": "..."}` is an error, not a silent full-price checkout.
- **Administrative operations** are everything under `/admin/*`. Authentication is out of scope,
  but in production these routes would sit behind an auth check.

A runnable walkthrough of every endpoint is in [`scripts/demo.sh`](../scripts/demo.sh).

---

## Error format

Every non-2xx response has this shape:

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

`code` is stable, and clients should branch on it. `message` is for humans. `details` is optional
and code-specific. Each code always maps to the same HTTP status:

| Status | Code                         | Meaning                                                                                                                                                                                                                                     |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `INVALID_JSON`               | Body is not valid JSON                                                                                                                                                                                                                      |
| 400    | `VALIDATION_ERROR`           | Body has the wrong shape, an invalid value or unknown fields. `details.field` names the first offending field. `details.issues[]` lists every problem as `{ path, message }`. Unknown fields also carry `unknownFields` and `allowedFields` |
| 404    | `NOT_FOUND`                  | Unknown route                                                                                                                                                                                                                               |
| 404    | `PRODUCT_NOT_FOUND`          | Product id (path or body) does not exist                                                                                                                                                                                                    |
| 404    | `CART_NOT_FOUND`             | Cart id does not exist                                                                                                                                                                                                                      |
| 404    | `CART_ITEM_NOT_FOUND`        | Product is not in this cart                                                                                                                                                                                                                 |
| 404    | `ORDER_NOT_FOUND`            | Order id does not exist                                                                                                                                                                                                                     |
| 409    | `ITEM_ALREADY_IN_CART`       | Product already in cart. Use `PATCH` to change its quantity                                                                                                                                                                                 |
| 409    | `CART_ALREADY_CHECKED_OUT`   | Cart is closed. `details.orderId` points to its order                                                                                                                                                                                       |
| 409    | `INSUFFICIENT_INVENTORY`     | Requested quantity exceeds current stock. `details.items[]` lists each shortfall                                                                                                                                                            |
| 409    | `COUPON_ALREADY_REDEEMED`    | Coupon was already used by another order                                                                                                                                                                                                    |
| 409    | `COUPON_CODE_TAKEN`          | A manual coupon's custom code is already in use. `details.code` names it                                                                                                                                                                    |
| 409    | `MILESTONE_NOT_REACHED`      | No order milestone reached yet, so no coupon can be generated                                                                                                                                                                               |
| 409    | `MILESTONE_ALREADY_REWARDED` | The latest milestone already has a coupon                                                                                                                                                                                                   |
| 422    | `CART_EMPTY`                 | Checkout of a cart with no items                                                                                                                                                                                                            |
| 422    | `COUPON_NOT_FOUND`           | `couponCode` does not exist                                                                                                                                                                                                                 |
| 500    | `INTERNAL_ERROR`             | Unexpected failure. Nothing partial was committed                                                                                                                                                                                           |
| 503    | `SERVICE_BUSY`               | Could not get the database write lock in time. Safe to retry, and `Retry-After: 1` is set                                                                                                                                                   |

---

## Products

### `GET /products`

`200 OK`

```json
{
  "products": [
    {
      "id": "canvas-sneakers",
      "name": "Canvas Sneakers",
      "priceCents": 5499,
      "inventory": 40
    },
    {
      "id": "limited-edition-print",
      "name": "Limited Edition Art Print",
      "priceCents": 12000,
      "inventory": 3
    }
  ]
}
```

### `GET /products/:productId`

`200 OK` with a single product object. Errors: `404 PRODUCT_NOT_FOUND`.

---

## Carts

A cart is `open` until it is checked out, then `checked_out` permanently. A checked-out cart
rejects every mutation with `409 CART_ALREADY_CHECKED_OUT`.

**Prices in a cart are live.** Each line shows the product's current price, which is the price
checkout will charge. `inStock: false` warns that current stock no longer covers the line. Carts
do **not** reserve inventory.

### Cart object

```json
{
  "id": "16f82ac1-fa1e-48b4-b560-a6054a11a613",
  "status": "open",
  "orderId": null,
  "currency": "USD",
  "items": [
    {
      "productId": "classic-tee",
      "name": "Classic Cotton T-Shirt",
      "unitPriceCents": 1999,
      "quantity": 3,
      "lineTotalCents": 5997,
      "availableInventory": 100,
      "inStock": true
    }
  ],
  "itemCount": 3,
  "subtotalCents": 5997,
  "createdAt": "2026-12-06T17:56:32.911Z",
  "updatedAt": "2026-12-06T17:56:32.970Z"
}
```

`orderId` is set once the cart is checked out.

### `POST /carts`

Creates an empty cart. Takes no body (an empty JSON object is also accepted).

`201 Created` with a cart object.

### `GET /carts/:cartId`

`200 OK` with a cart object. Errors: `404 CART_NOT_FOUND`.

### `POST /carts/:cartId/items`

Adds a product that is **not yet** in the cart.

```json
{ "productId": "classic-tee", "quantity": 2 }
```

- `quantity` must be a JSON integer from 1 to 1000. `"2"`, `1.5`, `0` and negative values are rejected.

`201 Created` with the updated cart.

| Status | Code                                  | When                                                                                                                                               |
| ------ | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`                    | Missing or invalid `productId`/`quantity`, or unknown fields                                                                                       |
| 404    | `CART_NOT_FOUND`, `PRODUCT_NOT_FOUND` |                                                                                                                                                    |
| 409    | `ITEM_ALREADY_IN_CART`                | The product is already in the cart (`details.quantity` is its current quantity). Adds never increment, so a retried add cannot double the quantity |
| 409    | `INSUFFICIENT_INVENTORY`              | `quantity` exceeds current stock                                                                                                                   |
| 409    | `CART_ALREADY_CHECKED_OUT`            |                                                                                                                                                    |

### `PATCH /carts/:cartId/items/:productId`

Sets the line's quantity to an absolute value, so it is idempotent.

```json
{ "quantity": 3 }
```

`200 OK` with the updated cart. Errors: `400 VALIDATION_ERROR`, `404 CART_NOT_FOUND`,
`404 PRODUCT_NOT_FOUND`, `404 CART_ITEM_NOT_FOUND`, `409 INSUFFICIENT_INVENTORY`,
`409 CART_ALREADY_CHECKED_OUT`.

### `DELETE /carts/:cartId/items/:productId`

Removes the line. `200 OK` with the updated cart. Errors: `404 CART_NOT_FOUND`,
`404 CART_ITEM_NOT_FOUND`, `409 CART_ALREADY_CHECKED_OUT`.

---

## Checkout

### `POST /carts/:cartId/checkout`

Places an order for the cart, optionally applying a coupon. The body is optional:

```json
{ "couponCode": "SAVE10-ZSSZY7WF" }
```

Coupon codes are case-insensitive, and surrounding whitespace is ignored.

Checkout is atomic. Either an order is created, inventory is decremented, the coupon is consumed
and the cart is closed, or none of these happen.

**Retries are safe.** The cart is the idempotency key:

| Situation                                                                      | Response                                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| First successful checkout                                                      | `201 Created`, order body, `Location: /orders/{id}`, `Idempotent-Replayed: false`              |
| Repeat of a successful checkout with the **same** `couponCode` (or none again) | `200 OK`, **the same order**, `Idempotent-Replayed: true`. Nothing is created or charged again |
| Repeat with a **different** `couponCode`                                       | `409 CART_ALREADY_CHECKED_OUT`, `details: { orderId, couponCode }`                             |
| Repeat after a **failed** attempt                                              | Evaluated again from scratch. Failed attempts leave no side effects                            |

Validation runs in this order, and the first failure is returned: cart exists and is open (or
replays) → cart not empty → stock covers every line → coupon exists and is unused.

`201 Created`

```json
{
  "id": "ff9d6ccc-d173-420c-a0ab-06ee637cfd95",
  "orderNumber": 3,
  "cartId": "c3399e61-a426-421a-be7b-b77275e2f63b",
  "status": "placed",
  "currency": "USD",
  "items": [
    {
      "productId": "denim-jacket",
      "productName": "Denim Jacket",
      "unitPriceCents": 7950,
      "quantity": 1,
      "lineTotalCents": 7950
    }
  ],
  "subtotalCents": 7950,
  "discount": {
    "couponCode": "SAVE10-ZSSZY7WF",
    "percent": 10,
    "amountCents": 795
  },
  "discountCents": 795,
  "totalCents": 7155,
  "createdAt": "2026-12-06T17:56:33.102Z"
}
```

`discount` is `null` when no coupon was used. `totalCents = subtotalCents - discountCents`, and the
discount is `round_half_up(subtotal × percent / 100)`, capped at the subtotal.

| Status | Code                       | When                                                                                           |
| ------ | -------------------------- | ---------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`         | `couponCode` is not a non-empty string, or the body has unknown fields                         |
| 404    | `CART_NOT_FOUND`           |                                                                                                |
| 409    | `CART_ALREADY_CHECKED_OUT` | Retry with a different coupon (see above)                                                      |
| 409    | `INSUFFICIENT_INVENTORY`   | `details.items[]` lists every line that stock cannot cover. Nothing is reserved or decremented |
| 409    | `COUPON_ALREADY_REDEEMED`  | The coupon is not consumed or affected otherwise                                               |
| 422    | `CART_EMPTY`               |                                                                                                |
| 422    | `COUPON_NOT_FOUND`         |                                                                                                |
| 503    | `SERVICE_BUSY`             | Retry. It is safe for the reasons above                                                        |

---

## Orders

### `GET /orders/:orderId`

`200 OK` with the order object shown above. The order is built entirely from data snapshotted at
checkout: product name, unit price, quantities and discount. Later product changes never alter it.
Errors: `404 ORDER_NOT_FOUND`.

---

## Admin

### `POST /admin/coupons`

Generates a coupon for the **latest** order milestone reached, if that milestone has no coupon
yet. A milestone is reached every `n` successfully placed orders (`COUPON_NTH_ORDER`), and every
placed order counts, including discounted ones. Each coupon is worth `x`% (`COUPON_DISCOUNT_PERCENT`),
snapshotted when it is generated.

Only the latest milestone is eligible. If orders 5 and 10 were both reached before generation was
requested (n = 5), one coupon is generated, for milestone 10. Milestone 5 is forfeited.

No body. `201 Created`:

```json
{
  "code": "SAVE10-ZSSZY7WF",
  "kind": "milestone",
  "milestone": 2,
  "discountPercent": 10,
  "status": "available",
  "createdAt": "2026-12-06T17:56:33.036Z",
  "redeemedOrderId": null,
  "redeemedAt": null
}
```

| Status | Code                         | Details                                                             |
| ------ | ---------------------------- | ------------------------------------------------------------------- |
| 409    | `MILESTONE_NOT_REACHED`      | `{ ordersPlaced, nthOrder, ordersUntilNextMilestone }`              |
| 409    | `MILESTONE_ALREADY_REWARDED` | `{ milestone, couponCode, ordersPlaced, ordersUntilNextMilestone }` |

Concurrent generation requests produce exactly one coupon per milestone.

### `POST /admin/coupons/manual`

Issues a coupon at any time, outside the milestone scheme: a promotion, an apology, a test code.

```json
{ "discountPercent": 20, "code": "WELCOME20" }
```

- `discountPercent` is required: an integer from 1 to 100.
- `code` is optional. It's 3–32 letters, digits or hyphens, starting with a letter or digit,
  case-insensitive and stored upper-case. Omit it to get a random `SAVE{percent}-XXXXXXXX` code.

`201 Created`:

```json
{
  "code": "WELCOME20",
  "kind": "manual",
  "milestone": null,
  "discountPercent": 20,
  "status": "available",
  "createdAt": "2026-12-07T10:15:00.000Z",
  "redeemedOrderId": null,
  "redeemedAt": null
}
```

A manual coupon redeems at checkout exactly like a milestone coupon: single use, case-insensitive,
and never consumed by a failed checkout. It never counts toward or against milestone rewards, so
`POST /admin/coupons` behaves exactly as if it didn't exist.

| Status | Code                | When                                                                        |
| ------ | ------------------- | --------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`  | Missing or invalid `discountPercent`, a malformed `code`, or unknown fields |
| 409    | `COUPON_CODE_TAKEN` | Another coupon (of either kind) already uses this code                      |

Retries: with a custom code, a retry gets `COUPON_CODE_TAKEN` and creates nothing. Without one,
each call creates a new coupon, so send a code if your client may retry.

### `GET /admin/coupons`

`200 OK`, `{ "coupons": [ <coupon>, ... ] }`, oldest first. `kind` is `milestone` or `manual`;
`milestone` is null for manual coupons. `status` is `available` or `redeemed`.

### `GET /admin/orders`

`200 OK`, `{ "orders": [ <order>, ... ] }` ordered by `orderNumber`. This is unpaginated, which
is a deliberate simplification for the exercise.

### `PATCH /admin/products/:productId`

Changes a product's current price and/or sets its absolute inventory. At least one field is required.

```json
{ "priceCents": 1500, "inventory": 10 }
```

`200 OK` with the product. Errors: `400 VALIDATION_ERROR`, `404 PRODUCT_NOT_FOUND`. Existing
orders are unaffected. Open carts show, and will be charged, the new price.

### `GET /admin/report`

A read-only summary. Repeated calls never change state, and a reachable milestone is reported,
never auto-generated.

`200 OK`

```json
{
  "generatedAt": "2026-12-06T17:56:33.165Z",
  "currency": "USD",
  "totalOrders": 3,
  "products": [
    {
      "productId": "classic-tee",
      "name": "Classic Cotton T-Shirt",
      "quantitySold": 3,
      "grossRevenueCents": 5997
    },
    {
      "productId": "denim-jacket",
      "name": "Denim Jacket",
      "quantitySold": 1,
      "grossRevenueCents": 7950
    },
    {
      "productId": "wool-beanie",
      "name": "Wool Beanie",
      "quantitySold": 1,
      "grossRevenueCents": 1250
    }
  ],
  "revenue": { "grossCents": 15197, "discountCents": 795, "netCents": 14402 },
  "coupons": {
    "generated": 1,
    "available": 0,
    "redeemed": 1,
    "byKind": { "milestone": 1, "manual": 0 }
  },
  "rewards": {
    "nthOrder": 2,
    "discountPercent": 10,
    "ordersPlaced": 3,
    "latestMilestone": 2,
    "latestMilestoneRewarded": true,
    "eligibleForGeneration": false,
    "ordersUntilNextMilestone": 1
  }
}
```

(`products` lists every product, including those with zero sales. The example is trimmed.)

How it reconciles with the rest of the API:

- `totalOrders` = number of orders in `GET /admin/orders`
- `revenue.grossCents` = Σ `subtotalCents` = Σ `products[].grossRevenueCents` = Σ order `lineTotalCents`
- `revenue.discountCents` = Σ order `discountCents`
- `revenue.netCents` = Σ order `totalCents` = gross − discounts
- `products[].quantitySold` = Σ order line `quantity` for that product
- `coupons.generated/available/redeemed` = counts of `GET /admin/coupons` by `status` (both kinds)
- `coupons.byKind.*` = counts of `GET /admin/coupons` by `kind`

The report computes these from one consistent database snapshot and checks the identities itself.
A mismatch is a 500 (a bug), never a silently wrong number.

---

## Meta

| Method | Path            | Response                              |
| ------ | --------------- | ------------------------------------- |
| GET    | `/`             | `200 {"message":"Hello, World!"}`     |
| GET    | `/health`       | `200 {"status":"ok","database":"ok"}` |
| GET    | `/openapi.json` | `200` with the OpenAPI 3.1 document   |
| GET    | `/docs`         | `200` Swagger UI (HTML)               |
