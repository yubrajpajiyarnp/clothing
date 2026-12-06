CREATE TABLE IF NOT EXISTS product_reviews (
  id serial PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  reviewer_hash text NOT NULL,
  display_name text NOT NULL,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL,
  UNIQUE (product_id, reviewer_hash)
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_recent ON product_reviews(product_id, id DESC);
