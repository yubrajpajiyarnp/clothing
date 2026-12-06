ALTER TABLE product_reviews ADD COLUMN IF NOT EXISTS verified_sale_id integer REFERENCES retail_sales(id) ON DELETE SET NULL;
