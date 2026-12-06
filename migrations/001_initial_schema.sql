-- Core schema for cartlogic.
-- Money columns are INTEGER minor units (cents). Every invariant SQLite can enforce is a
-- CHECK / UNIQUE / FOREIGN KEY constraint, so it holds even if application code is wrong.

CREATE TABLE products (
  id          TEXT PRIMARY KEY,
  name        TEXT    NOT NULL CHECK (length(name) > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  inventory   INTEGER NOT NULL CHECK (inventory >= 0),          -- invariant: never oversell
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE carts (
  id         TEXT PRIMARY KEY,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'checked_out')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE cart_items (
  cart_id    TEXT    NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id TEXT    NOT NULL REFERENCES products (id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  added_at   TEXT    NOT NULL,
  PRIMARY KEY (cart_id, product_id)                               -- one line per product
);

CREATE TABLE coupons (
  code              TEXT PRIMARY KEY,
  -- Order count that earned this coupon (n, 2n, 3n, ...). UNIQUE => one coupon per milestone.
  milestone         INTEGER NOT NULL UNIQUE CHECK (milestone > 0),
  -- Snapshot of x at generation time, so later config changes do not alter issued coupons.
  discount_percent  INTEGER NOT NULL CHECK (discount_percent BETWEEN 1 AND 100),
  created_at        TEXT    NOT NULL,
  -- UNIQUE => a coupon is attached to at most one order.
  redeemed_order_id TEXT UNIQUE REFERENCES orders (id),
  redeemed_at       TEXT,
  CHECK ((redeemed_order_id IS NULL) = (redeemed_at IS NULL))
);

CREATE TABLE orders (
  id               TEXT PRIMARY KEY,
  -- 1-based sequence of successfully placed orders; drives coupon milestones.
  order_number     INTEGER NOT NULL UNIQUE CHECK (order_number > 0),
  -- UNIQUE => a cart produces at most one order.
  cart_id          TEXT    NOT NULL UNIQUE REFERENCES carts (id),
  subtotal_cents   INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents   INTEGER NOT NULL CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents),
  total_cents      INTEGER NOT NULL CHECK (total_cents = subtotal_cents - discount_cents),
  -- UNIQUE => a coupon is redeemed by at most one order.
  coupon_code      TEXT UNIQUE REFERENCES coupons (code),
  discount_percent INTEGER CHECK (discount_percent BETWEEN 1 AND 100),
  created_at       TEXT    NOT NULL,
  CHECK ((coupon_code IS NULL) = (discount_percent IS NULL)),
  CHECK (coupon_code IS NOT NULL OR discount_cents = 0)
);

-- Immutable snapshot of what was bought and the price charged.
CREATE TABLE order_items (
  order_id         TEXT    NOT NULL REFERENCES orders (id),
  product_id       TEXT    NOT NULL REFERENCES products (id),
  product_name     TEXT    NOT NULL,
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  quantity         INTEGER NOT NULL CHECK (quantity > 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents = unit_price_cents * quantity),
  PRIMARY KEY (order_id, product_id)
);

CREATE INDEX idx_cart_items_product ON cart_items (product_id);
CREATE INDEX idx_order_items_product ON order_items (product_id);
