-- Checkout records which retail sale used each offer (lib/retail-promotions.js
-- reads and writes promotion_redemptions.retail_sale_id). 001 shipped without
-- the column, so every sale with an active offer failed on Postgres whenever the
-- runtime ensureColumn() could not ALTER the table (non-owner DB user).
ALTER TABLE public.promotion_redemptions ADD COLUMN IF NOT EXISTS retail_sale_id integer;
CREATE INDEX IF NOT EXISTS idx_promotion_redemptions_sale ON public.promotion_redemptions (promotion_id, retail_sale_id);
