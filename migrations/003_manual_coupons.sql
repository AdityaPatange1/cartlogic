-- Coupons can now be issued manually by an admin, not only for order milestones.
-- Adds `kind` and makes `milestone` nullable (set only for milestone coupons). SQLite can't relax
-- NOT NULL in place, so the table is rebuilt; the runner turns foreign-key enforcement off around
-- migrations and checks for broken references before committing.

CREATE TABLE coupons_new (
  code              TEXT PRIMARY KEY,
  kind              TEXT    NOT NULL CHECK (kind IN ('milestone', 'manual')),
  -- Order count that earned a milestone coupon; NULL for manual coupons.
  -- UNIQUE => one coupon per milestone (NULLs don't collide).
  milestone         INTEGER UNIQUE CHECK (milestone > 0),
  discount_percent  INTEGER NOT NULL CHECK (discount_percent BETWEEN 1 AND 100),
  created_at        TEXT    NOT NULL,
  redeemed_order_id TEXT UNIQUE REFERENCES orders (id),
  redeemed_at       TEXT,
  CHECK ((redeemed_order_id IS NULL) = (redeemed_at IS NULL)),
  CHECK ((kind = 'milestone') = (milestone IS NOT NULL))
);

INSERT INTO coupons_new (code, kind, milestone, discount_percent, created_at, redeemed_order_id, redeemed_at)
SELECT code, 'milestone', milestone, discount_percent, created_at, redeemed_order_id, redeemed_at
  FROM coupons;

DROP TABLE coupons;
ALTER TABLE coupons_new RENAME TO coupons;
