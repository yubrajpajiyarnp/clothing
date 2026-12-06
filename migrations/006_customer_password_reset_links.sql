ALTER TABLE retail_customer_accounts ADD COLUMN IF NOT EXISTS reset_token_hash text;
ALTER TABLE retail_customer_accounts ADD COLUMN IF NOT EXISTS reset_expires_at bigint;
CREATE UNIQUE INDEX IF NOT EXISTS idx_retail_customer_reset_token ON retail_customer_accounts(reset_token_hash) WHERE reset_token_hash IS NOT NULL;
