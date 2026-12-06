-- Seed catalogue. `limited-edition-print` has deliberately scarce inventory so overselling and
-- concurrent checkout behaviour can be exercised.
INSERT INTO products (id, name, price_cents, inventory) VALUES
  ('classic-tee',           'Classic Cotton T-Shirt',     1999, 100),
  ('denim-jacket',          'Denim Jacket',               7950,  25),
  ('canvas-sneakers',       'Canvas Sneakers',            5499,  40),
  ('wool-beanie',           'Wool Beanie',                1250,  60),
  ('leather-wallet',        'Leather Wallet',             3333,  30),
  ('limited-edition-print', 'Limited Edition Art Print', 12000,   3);
