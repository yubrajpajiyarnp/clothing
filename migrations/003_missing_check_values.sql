-- 001 only allowed the event 'REPRINT_REQUESTED', but the app also records
-- 'VOIDED' (lib/retail-void.js), 'RETURN_APPROVED' (lib/retail-returns.js) and
-- 'DISCOUNT_APPROVED' (lib/retail-sales.js). Each of those inserts runs inside
-- the void / return / checkout transaction, so the rejected insert rolled the
-- whole action back on Postgres.
ALTER TABLE public.retail_sale_audit DROP CONSTRAINT IF EXISTS retail_sale_audit_event_check;
ALTER TABLE public.retail_sale_audit ADD CONSTRAINT retail_sale_audit_event_check
  CHECK (event = ANY (ARRAY['REPRINT_REQUESTED'::text, 'VOIDED'::text, 'RETURN_APPROVED'::text, 'DISCOUNT_APPROVED'::text]));

-- Rejecting a purchase order sets status 'REJECTED' (lib/retail-purchasing.js),
-- which 001 also left out, so Reject failed on Postgres.
ALTER TABLE public.purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_status_check;
ALTER TABLE public.purchase_orders ADD CONSTRAINT purchase_orders_status_check
  CHECK (status = ANY (ARRAY['DRAFT'::text, 'PENDING_APPROVAL'::text, 'APPROVED'::text, 'REJECTED'::text, 'PARTIALLY_RECEIVED'::text, 'RECEIVED'::text, 'CANCELLED'::text, 'CLOSED'::text]));
