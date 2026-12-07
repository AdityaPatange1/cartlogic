/**
 * Builds the OpenAPI 3.1 document from the same Zod schemas that validate requests and type
 * responses. `OPERATIONS` keeps each endpoint's contract for the test-time response checks.
 */
import fs from "node:fs";
import path from "node:path";
import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  type ResponseConfig,
  type RouteConfig,
} from "@asteasolutions/zod-to-openapi";
import type { ZodType } from "zod";
import { ERROR_STATUS, type ErrorCode } from "../errors.ts";
import { MAX_LINE_QUANTITY } from "./requests.ts";
import {
  AddItemRequest,
  CheckoutRequest,
  CreateManualCouponRequest,
  EmptyBody,
  UpdateItemRequest,
  UpdateProductRequest,
} from "./requests.ts";
import {
  CartSchema,
  CouponListSchema,
  CouponSchema,
  ErrorResponseSchema,
  HealthSchema,
  HelloSchema,
  OrderListSchema,
  OrderSchema,
  ProductListSchema,
  ProductSchema,
  SalesReportSchema,
} from "./responses.ts";
import { z } from "./zod.ts";

// ---------------------------------------------------------------------------------------------
// Error documentation: every code must be described here (enforced by the Record type).

/** A description and example for every error code. The type makes a new code without docs a compile error. */
const ERROR_DOCS: Record<
  ErrorCode,
  { summary: string; message: string; details?: Record<string, unknown> }
> = {
  INVALID_JSON: {
    summary: "Body is not valid JSON",
    message: "Request body is not valid JSON",
  },
  VALIDATION_ERROR: {
    summary: "Body has the wrong shape, an invalid value or unknown fields",
    message: `quantity must be an integer between 1 and ${MAX_LINE_QUANTITY}`,
    details: {
      field: "quantity",
      issues: [
        {
          path: "quantity",
          message: `quantity must be an integer between 1 and ${MAX_LINE_QUANTITY}`,
        },
      ],
    },
  },
  NOT_FOUND: { summary: "Unknown route", message: "Route GET /nope not found" },
  PRODUCT_NOT_FOUND: {
    summary: "Product does not exist",
    message: "Product nope does not exist",
    details: { productId: "nope" },
  },
  CART_NOT_FOUND: {
    summary: "Cart does not exist",
    message: "Cart 0000 does not exist",
    details: { cartId: "0000" },
  },
  CART_ITEM_NOT_FOUND: {
    summary: "Product is not in this cart",
    message: "classic-tee is not in the cart",
    details: { productId: "classic-tee" },
  },
  ORDER_NOT_FOUND: {
    summary: "Order does not exist",
    message: "Order 0000 does not exist",
    details: { orderId: "0000" },
  },
  ITEM_ALREADY_IN_CART: {
    summary:
      "Product already in cart; use PATCH to change its quantity (adds never increment)",
    message: "classic-tee is already in the cart; update its quantity instead",
    details: { productId: "classic-tee", quantity: 2 },
  },
  CART_ALREADY_CHECKED_OUT: {
    summary:
      "Cart is closed (or a checkout retry asked for a different coupon)",
    message: "Cart has already been checked out and can no longer change",
    details: {
      cartId: "16f82ac1-fa1e-48b4-b560-a6054a11a613",
      orderId: "ff9d6ccc-d173-420c-a0ab-06ee637cfd95",
    },
  },
  INSUFFICIENT_INVENTORY: {
    summary:
      "Requested quantity exceeds current stock; details list every short line",
    message: "Not enough inventory to fulfil the cart",
    details: {
      items: [
        { productId: "limited-edition-print", requested: 3, available: 1 },
      ],
    },
  },
  COUPON_ALREADY_REDEEMED: {
    summary: "Coupon was already used by another order",
    message: "Coupon SAVE10-ZSSZY7WF has already been redeemed",
    details: { couponCode: "SAVE10-ZSSZY7WF" },
  },
  COUPON_CODE_TAKEN: {
    summary: "Another coupon already uses this code",
    message: "Coupon code WELCOME20 is already taken",
    details: { code: "WELCOME20" },
  },
  MILESTONE_NOT_REACHED: {
    summary: "No order milestone reached yet",
    message: "No coupon available yet: one is earned every 5 orders",
    details: { ordersPlaced: 3, nthOrder: 5, ordersUntilNextMilestone: 2 },
  },
  MILESTONE_ALREADY_REWARDED: {
    summary: "The latest milestone already has a coupon",
    message: "Milestone 5 already has a coupon",
    details: {
      milestone: 5,
      couponCode: "SAVE10-ZSSZY7WF",
      ordersPlaced: 6,
      ordersUntilNextMilestone: 4,
    },
  },
  CART_EMPTY: {
    summary: "Cart has no items",
    message: "Cannot check out an empty cart",
    details: { cartId: "0000" },
  },
  COUPON_NOT_FOUND: {
    summary: "Coupon code does not exist",
    message: "Coupon NOPE does not exist",
    details: { couponCode: "NOPE" },
  },
  INTERNAL_ERROR: {
    summary: "Unexpected failure; nothing partial was committed",
    message: "Internal server error",
  },
  SERVICE_BUSY: {
    summary:
      "Database write lock not acquired in time; safe to retry (see Retry-After)",
    message: "The store is busy, please retry the request",
    details: { retryable: true },
  },
};

/** `Retry-After`, sent with every 503. */
const RETRY_AFTER_HEADER = {
  "Retry-After": {
    description: "Seconds to wait before retrying.",
    schema: { type: "integer" as const, example: 1 },
  },
};

/**
 * Build error responses grouped by each code's status, so a code can't land under the wrong one.
 *
 * @param codes - Error codes the endpoint can return.
 * @returns Responses keyed by status.
 */
function errorResponses(
  codes: readonly ErrorCode[],
): Record<number, ResponseConfig> {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of codes)
    byStatus.set(ERROR_STATUS[code], [
      ...(byStatus.get(ERROR_STATUS[code]) ?? []),
      code,
    ]);

  const responses: Record<number, ResponseConfig> = {};
  for (const [status, statusCodes] of byStatus) {
    responses[status] = {
      description: statusCodes
        .map((c) => `\`${c}\`: ${ERROR_DOCS[c].summary}`)
        .join("\n\n"),
      ...(status === 503 ? { headers: RETRY_AFTER_HEADER } : {}),
      content: {
        "application/json": {
          schema: ErrorResponseSchema,
          examples: Object.fromEntries(
            statusCodes.map((code) => {
              const { summary, message, details } = ERROR_DOCS[code];
              return [
                code,
                {
                  summary,
                  value: {
                    error: { code, message, ...(details ? { details } : {}) },
                  },
                },
              ];
            }),
          ),
        },
      },
    };
  }
  return responses;
}

// ---------------------------------------------------------------------------------------------
// Operation registry

/** What the response checker needs to know about one endpoint. */
export interface OperationContract {
  /** HTTP method, e.g. `POST`. */
  method: string;
  /** Path template, e.g. `/carts/{cartId}`. */
  path: string;
  /** Matches real paths for the template. */
  matcher: RegExp;
  /** Body schema per status. */
  responses: Map<number, ZodType | undefined>;
  /** Allowed error codes per status. */
  errorCodes: Map<number, Set<ErrorCode>>;
}

/** Collects schemas, parameters and paths for the generator. */
const registry = new OpenAPIRegistry();

/** Every registered endpoint. */
export const OPERATIONS: OperationContract[] = [];

/** Codes any endpoint can return. */
const ALWAYS: ErrorCode[] = ["INTERNAL_ERROR"];
/** Codes any endpoint with a JSON body can return. */
const WITH_BODY: ErrorCode[] = ["INVALID_JSON", "VALIDATION_ERROR"];
/** Codes any endpoint that writes can return. */
const WRITES: ErrorCode[] = ["SERVICE_BUSY"];

/** A success response for an endpoint. */
type Success = {
  /** HTTP status. */
  status: number;
  /** When it's returned. */
  description: string;
  /** JSON body schema. */
  schema: ZodType;
  /** Response headers, if any. */
  headers?: ResponseConfig["headers"];
};

/**
 * Register an endpoint in the spec and record its contract for runtime checks.
 *
 * @param config - Route config (as for `registerPath`, minus `responses`).
 * @param config.success - Success responses.
 * @param config.errors - Error codes it can return (INTERNAL_ERROR is added).
 * @param config.admin - Marks an admin-only endpoint.
 */
function operation(
  config: Omit<RouteConfig, "responses"> & {
    success: Success[];
    errors: ErrorCode[];
    admin?: boolean;
  },
): void {
  const { success, errors, admin, ...route } = config;
  const codes = [...new Set([...errors, ...ALWAYS])];
  const responses: Record<number, ResponseConfig> = {};
  for (const s of success) {
    responses[s.status] = {
      description: s.description,
      ...(s.headers ? { headers: s.headers } : {}),
      content: { "application/json": { schema: s.schema } },
    };
  }
  Object.assign(responses, errorResponses(codes));

  registry.registerPath({
    ...route,
    ...(admin
      ? {
          "x-administrative": true,
          description: `**Administrative operation.** Authentication is out of scope for this exercise; in production this route sits behind admin auth.\n\n${route.description ?? ""}`,
        }
      : {}),
    responses,
  });

  const errorCodes = new Map<number, Set<ErrorCode>>();
  for (const code of codes)
    errorCodes.set(
      ERROR_STATUS[code],
      (errorCodes.get(ERROR_STATUS[code]) ?? new Set()).add(code),
    );
  OPERATIONS.push({
    method: route.method.toUpperCase(),
    path: route.path,
    matcher: new RegExp(`^${route.path.replace(/\{[^}]+\}/g, "[^/]+")}$`),
    responses: new Map([
      ...success.map((s) => [s.status, s.schema] as const),
      ...[...errorCodes.keys()].map(
        (status) => [status, ErrorResponseSchema] as const,
      ),
    ]),
    errorCodes,
  });
}

/**
 * A JSON request body for `registerPath`.
 *
 * @param schema - Body schema.
 * @param description - What the body is.
 * @param required - False if the body may be omitted.
 * @returns The `request.body` part of a route config.
 */
const jsonBody = (schema: ZodType, description: string, required = true) => ({
  body: { description, required, content: { "application/json": { schema } } },
});

/** The `cartId` path parameter. */
const CartIdParam = registry.registerParameter(
  "CartId",
  z.string().openapi({
    param: { name: "cartId", in: "path", description: "Cart id (UUID)." },
    format: "uuid",
    example: "16f82ac1-fa1e-48b4-b560-a6054a11a613",
  }),
);
/** The `productId` path parameter. */
const ProductIdParam = registry.registerParameter(
  "ProductId",
  z.string().openapi({
    param: {
      name: "productId",
      in: "path",
      description: "Product id (slug).",
    },
    example: "classic-tee",
  }),
);
/** The `orderId` path parameter. */
const OrderIdParam = registry.registerParameter(
  "OrderId",
  z.string().openapi({
    param: { name: "orderId", in: "path", description: "Order id (UUID)." },
    format: "uuid",
    example: "ff9d6ccc-d173-420c-a0ab-06ee637cfd95",
  }),
);

// ---- Meta -----------------------------------------------------------------------------------

operation({
  method: "get",
  path: "/",
  operationId: "hello",
  tags: ["Meta"],
  summary: "Hello world",
  success: [{ status: 200, description: "Greeting.", schema: HelloSchema }],
  errors: [],
});
operation({
  method: "get",
  path: "/health",
  operationId: "getHealth",
  tags: ["Meta"],
  summary: "Liveness and database connectivity",
  success: [
    {
      status: 200,
      description: "Service and database are reachable.",
      schema: HealthSchema,
    },
  ],
  errors: [],
});
operation({
  method: "get",
  path: "/openapi.json",
  operationId: "getOpenApiDocument",
  tags: ["Meta"],
  summary: "This OpenAPI document",
  description: "Interactive documentation is served at `/docs`.",
  success: [
    {
      status: 200,
      description: "OpenAPI 3.1 document.",
      schema: z.record(z.string(), z.unknown()),
    },
  ],
  errors: [],
});

// ---- Products -------------------------------------------------------------------------------

operation({
  method: "get",
  path: "/products",
  operationId: "listProducts",
  tags: ["Products"],
  summary: "List the catalogue",
  success: [
    {
      status: 200,
      description: "All products, ordered by id.",
      schema: ProductListSchema,
    },
  ],
  errors: [],
});
operation({
  method: "get",
  path: "/products/{productId}",
  operationId: "getProduct",
  tags: ["Products"],
  summary: "Get a product",
  request: { params: z.object({ productId: ProductIdParam }) },
  success: [
    { status: 200, description: "The product.", schema: ProductSchema },
  ],
  errors: ["PRODUCT_NOT_FOUND"],
});

// ---- Carts ----------------------------------------------------------------------------------

/** Shared note on live cart pricing. */
const CART_PRICING_NOTE =
  "Prices are live: each line shows the product's current price, which is what checkout will charge. Carts do not reserve stock.";

operation({
  method: "post",
  path: "/carts",
  operationId: "createCart",
  tags: ["Carts"],
  summary: "Create an empty cart",
  request: jsonBody(EmptyBody, "No fields; may be omitted.", false),
  success: [
    {
      status: 201,
      description: "The new, empty, open cart.",
      schema: CartSchema,
    },
  ],
  errors: [...WITH_BODY],
});
operation({
  method: "get",
  path: "/carts/{cartId}",
  operationId: "getCart",
  tags: ["Carts"],
  summary: "View a cart",
  description: `${CART_PRICING_NOTE} \`inStock: false\` warns that a line can no longer be fulfilled. A checked-out cart shows its \`orderId\`.`,
  request: { params: z.object({ cartId: CartIdParam }) },
  success: [
    {
      status: 200,
      description: "The cart with line and subtotal amounts.",
      schema: CartSchema,
    },
  ],
  errors: ["CART_NOT_FOUND"],
});
operation({
  method: "post",
  path: "/carts/{cartId}/items",
  operationId: "addCartItem",
  tags: ["Carts"],
  summary: "Add a product to the cart",
  description:
    "Adds a product that is not yet in the cart. Adding a product already present is rejected with `ITEM_ALREADY_IN_CART` rather than incremented, so a retried request cannot double the quantity. The quantity is checked against current stock (advisory; checkout re-validates).",
  request: {
    params: z.object({ cartId: CartIdParam }),
    ...jsonBody(AddItemRequest, "Product and quantity to add."),
  },
  success: [
    { status: 201, description: "The updated cart.", schema: CartSchema },
  ],
  errors: [
    ...WITH_BODY,
    ...WRITES,
    "CART_NOT_FOUND",
    "PRODUCT_NOT_FOUND",
    "ITEM_ALREADY_IN_CART",
    "INSUFFICIENT_INVENTORY",
    "CART_ALREADY_CHECKED_OUT",
  ],
});
operation({
  method: "patch",
  path: "/carts/{cartId}/items/{productId}",
  operationId: "updateCartItem",
  tags: ["Carts"],
  summary: "Set a line's quantity",
  description:
    "Sets (does not increment) the quantity, so the request is idempotent.",
  request: {
    params: z.object({ cartId: CartIdParam, productId: ProductIdParam }),
    ...jsonBody(UpdateItemRequest, "New absolute quantity."),
  },
  success: [
    { status: 200, description: "The updated cart.", schema: CartSchema },
  ],
  errors: [
    ...WITH_BODY,
    ...WRITES,
    "CART_NOT_FOUND",
    "PRODUCT_NOT_FOUND",
    "CART_ITEM_NOT_FOUND",
    "INSUFFICIENT_INVENTORY",
    "CART_ALREADY_CHECKED_OUT",
  ],
});
operation({
  method: "delete",
  path: "/carts/{cartId}/items/{productId}",
  operationId: "removeCartItem",
  tags: ["Carts"],
  summary: "Remove a line",
  request: {
    params: z.object({ cartId: CartIdParam, productId: ProductIdParam }),
  },
  success: [
    { status: 200, description: "The updated cart.", schema: CartSchema },
  ],
  errors: [
    ...WRITES,
    "CART_NOT_FOUND",
    "CART_ITEM_NOT_FOUND",
    "CART_ALREADY_CHECKED_OUT",
  ],
});

// ---- Checkout & orders ----------------------------------------------------------------------

/** The `Idempotent-Replayed` checkout header. */
const IDEMPOTENT_REPLAYED = {
  description:
    "`true` when this response replays an earlier successful checkout of the same cart.",
  schema: { type: "string" as const, enum: ["true", "false"] },
};

operation({
  method: "post",
  path: "/carts/{cartId}/checkout",
  operationId: "checkoutCart",
  tags: ["Checkout"],
  summary: "Place the order (retry-safe)",
  description: [
    "Atomically validates the cart, prices it at **current** prices, applies an optional coupon, creates the order with an immutable line snapshot, decrements inventory, redeems the coupon and closes the cart. Either all of this happens or none of it does.",
    "",
    "**Idempotency: the cart is the key.**",
    "- First success → `201` with the new order.",
    "- Repeat with the same `couponCode` (or none again) → `200` with **the same order** and `Idempotent-Replayed: true`; nothing is created or charged again.",
    "- Repeat with a different `couponCode` → `409 CART_ALREADY_CHECKED_OUT`.",
    "- Repeat after a failure → evaluated again from scratch (failures have no side effects).",
    "",
    "Validation precedence: cart exists and is open → not empty → stock covers every line → coupon exists and is unused.",
    "",
    "Discount = round_half_up(subtotal × percent / 100), capped at the subtotal. Totals are never negative.",
  ].join("\n"),
  request: {
    params: z.object({ cartId: CartIdParam }),
    ...jsonBody(
      CheckoutRequest,
      "Optional coupon. The body may be omitted.",
      false,
    ),
  },
  success: [
    {
      status: 201,
      description: "Order placed by this request.",
      schema: OrderSchema,
      headers: {
        Location: {
          description: "URL of the new order.",
          schema: {
            type: "string",
            example: "/orders/ff9d6ccc-d173-420c-a0ab-06ee637cfd95",
          },
        },
        "Idempotent-Replayed": IDEMPOTENT_REPLAYED,
      },
    },
    {
      status: 200,
      description:
        "Replay: the cart was already checked out by an equivalent request; this is the original order.",
      schema: OrderSchema,
      headers: {
        Location: {
          description: "URL of the order.",
          schema: { type: "string" },
        },
        "Idempotent-Replayed": IDEMPOTENT_REPLAYED,
      },
    },
  ],
  errors: [
    ...WITH_BODY,
    ...WRITES,
    "CART_NOT_FOUND",
    "CART_ALREADY_CHECKED_OUT",
    "CART_EMPTY",
    "INSUFFICIENT_INVENTORY",
    "COUPON_NOT_FOUND",
    "COUPON_ALREADY_REDEEMED",
  ],
});
operation({
  method: "get",
  path: "/orders/{orderId}",
  operationId: "getOrder",
  tags: ["Orders"],
  summary: "Get an order",
  description:
    "Built entirely from the snapshot taken at checkout; later product changes never alter it.",
  request: { params: z.object({ orderId: OrderIdParam }) },
  success: [{ status: 200, description: "The order.", schema: OrderSchema }],
  errors: ["ORDER_NOT_FOUND"],
});

// ---- Admin ----------------------------------------------------------------------------------

operation({
  method: "post",
  path: "/admin/coupons",
  operationId: "generateCoupon",
  tags: ["Admin"],
  summary: "Generate the coupon for the latest milestone",
  admin: true,
  description:
    "A milestone is reached every `n` successfully placed orders (all orders count). Only the **latest** reached milestone can be rewarded; older unrewarded milestones are forfeited. At most one coupon exists per milestone, even under concurrent requests. The coupon snapshots the configured discount `x`.",
  request: jsonBody(EmptyBody, "No fields; may be omitted.", false),
  success: [
    { status: 201, description: "The generated coupon.", schema: CouponSchema },
  ],
  errors: [
    ...WITH_BODY,
    ...WRITES,
    "MILESTONE_NOT_REACHED",
    "MILESTONE_ALREADY_REWARDED",
  ],
});
operation({
  method: "post",
  path: "/admin/coupons/manual",
  operationId: "createManualCoupon",
  tags: ["Admin"],
  summary: "Issue a coupon outside the milestone scheme",
  admin: true,
  description:
    "Creates a single-use coupon at any time, with the percent off you choose and, optionally, your own code (case-insensitive; stored upper-case). Without a code, a random `SAVE{percent}-XXXXXXXX` code is generated. Manual coupons have `kind: manual` and `milestone: null`; they never count toward or against milestone rewards, and redeem at checkout exactly like milestone coupons. Retrying with the same custom code is safe (the retry gets `COUPON_CODE_TAKEN`); retrying without one creates another coupon.",
  request: jsonBody(
    CreateManualCouponRequest,
    "Percent off, and an optional custom code.",
  ),
  success: [
    { status: 201, description: "The new coupon.", schema: CouponSchema },
  ],
  errors: [...WITH_BODY, ...WRITES, "COUPON_CODE_TAKEN"],
});
operation({
  method: "get",
  path: "/admin/coupons",
  operationId: "listCoupons",
  tags: ["Admin"],
  summary: "List coupons",
  admin: true,
  success: [
    {
      status: 200,
      description: "All coupons ordered by milestone.",
      schema: CouponListSchema,
    },
  ],
  errors: [],
});
operation({
  method: "get",
  path: "/admin/orders",
  operationId: "listOrders",
  tags: ["Admin"],
  summary: "List orders",
  admin: true,
  description:
    "All orders ordered by `orderNumber`. Unpaginated (exercise scope).",
  success: [
    { status: 200, description: "All orders.", schema: OrderListSchema },
  ],
  errors: [],
});
operation({
  method: "patch",
  path: "/admin/products/{productId}",
  operationId: "updateProduct",
  tags: ["Admin"],
  summary: "Change price and/or inventory",
  admin: true,
  description:
    "Existing orders are unaffected (they snapshot prices). Open carts show, and will be charged, the new price.",
  request: {
    params: z.object({ productId: ProductIdParam }),
    ...jsonBody(UpdateProductRequest, "Fields to change."),
  },
  success: [
    { status: 200, description: "The updated product.", schema: ProductSchema },
  ],
  errors: [...WITH_BODY, ...WRITES, "PRODUCT_NOT_FOUND"],
});
operation({
  method: "get",
  path: "/admin/report",
  operationId: "getSalesReport",
  tags: ["Admin"],
  summary: "Sales, discount and coupon summary",
  admin: true,
  description: [
    "Read-only: repeated requests never change state (a reachable milestone is reported, never auto-generated). Computed from one consistent snapshot and self-checked. Reconciles with the other endpoints:",
    "- `totalOrders` = number of orders in `GET /admin/orders`",
    "- `revenue.grossCents` = Σ order `subtotalCents` = Σ `products[].grossRevenueCents`",
    "- `revenue.discountCents` = Σ order `discountCents`; `revenue.netCents` = Σ order `totalCents` = gross − discounts",
    "- `products[].quantitySold` = Σ order line quantities for that product",
    "- `coupons.*` = counts of `GET /admin/coupons` by status",
  ].join("\n"),
  success: [
    { status: 200, description: "The report.", schema: SalesReportSchema },
  ],
  errors: [],
});

// ---------------------------------------------------------------------------------------------
// Document

/**
 * The version from package.json (same relative path from `src/` and `dist/`).
 *
 * @returns The version string.
 */
function packageVersion(): string {
  // Same relative path from src/api and dist/api.
  const pkg = JSON.parse(
    fs.readFileSync(
      path.resolve(import.meta.dirname, "../../package.json"),
      "utf8",
    ),
  ) as { version: string };
  return pkg.version;
}

/** Conventions every client should know, shown at the top of the docs. */
const API_DESCRIPTION = `Checkout and rewards service for an ecommerce store. Customers build carts and check out; every *n*th placed order makes an *x*% coupon available, generated on admin request.

**Conventions**

- **Money** is always integer minor units (cents) in fields ending in \`Cents\`; the currency is reported as \`currency\`.
- **Errors** always use the \`ErrorResponse\` envelope. \`error.code\` is stable and each code maps to exactly one HTTP status; branch on the code, not the message. Unknown routes return \`404 NOT_FOUND\`.
- **Request bodies are strict**: unknown fields are rejected with \`400 VALIDATION_ERROR\` rather than ignored.
- **Retries**: checkout is idempotent per cart; \`PATCH\` sets absolute quantities; duplicate adds are rejected. \`503 SERVICE_BUSY\` is always safe to retry.
- **Administrative operations** are everything under \`/admin\` (tag *Admin*, extension \`x-administrative: true\`). Authentication is out of scope for this exercise.`;

/** The generated document, built on first use. */
let cached: ReturnType<OpenApiGeneratorV31["generateDocument"]> | undefined;

/**
 * The full OpenAPI document (built once, then cached).
 *
 * @returns The document.
 */
export function openApiDocument() {
  cached ??= new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "cartlogic API",
      version: packageVersion(),
      description: API_DESCRIPTION,
      license: { name: "GPL-3.0-only", identifier: "GPL-3.0-only" },
    },
    servers: [
      { url: "/", description: "The server hosting this document" },
      { url: "http://localhost:3000", description: "Local development" },
    ],
    tags: [
      { name: "Products", description: "Catalogue." },
      {
        name: "Carts",
        description: "Build a cart. Prices are live; stock is not reserved.",
      },
      {
        name: "Checkout",
        description: "Atomic, idempotent order placement with optional coupon.",
      },
      { name: "Orders", description: "Immutable order snapshots." },
      {
        name: "Admin",
        description:
          "Administrative operations (coupons, catalogue changes, reporting).",
      },
      { name: "Meta", description: "Health and documentation." },
    ],
  });
  return cached;
}
