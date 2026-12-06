-- Run the whole script in ONE go: every query below runs as the app's DB user.
-- If this first line errors with "permission denied to set role", see the note in chat.
SET ROLE thehairc_aadharuser;

-- ===================================================================
-- R1: who am I now + key counters as the app sees them
SELECT current_user AS acting_as, s.sequencename, s.last_value,
       (xpath('/row/m/text()', query_to_xml(format('SELECT max(id) AS m FROM public.%I',
              regexp_replace(s.sequencename, '_id_seq$', '')), false, true, '')))[1]::text::bigint AS max_id
FROM pg_sequences s
WHERE s.schemaname = 'public'
  AND s.sequencename IN ('retail_sales_id_seq', 'retail_sale_payments_id_seq', 'journal_entries_id_seq',
                         'journal_lines_id_seq', 'sessions_id_seq', 'promotions_id_seq');

-- ===================================================================
-- R2 (= Q3 again, as the app): counters that would reuse an existing id. Empty = good.
SELECT * FROM (
  SELECT c.table_name, s.sequencename,
         CASE WHEN s.last_value IS NULL THEN s.start_value ELSE s.last_value + s.increment_by END AS next_id,
         (xpath('/row/m/text()', query_to_xml(format('SELECT max(%I) AS m FROM public.%I', c.column_name, c.table_name), false, true, '')))[1]::text::bigint AS max_id
  FROM information_schema.columns c
  JOIN pg_sequences s ON s.schemaname = 'public'
   AND format('%I.%I', 'public', s.sequencename) = pg_get_serial_sequence(format('public.%I', c.table_name), c.column_name)
  WHERE c.table_schema = 'public'
) x
WHERE max_id IS NOT NULL AND next_id <= max_id
ORDER BY table_name;

-- ===================================================================
-- R3 (= Q5 again, as the app): create an offer. NOTHING IS SAVED. Real error, or "TEST OK".
DO $$
DECLARE pid integer;
BEGIN
  INSERT INTO promotions
    (name, code, description, offer_type, discount_type, discount_value, scope, buy_quantity, reward_quantity,
     reward_discount_percent, quantity_price_amount, minimum_order_amount, maximum_discount_amount, starts_at, ends_at,
     daily_start_time, daily_end_time, days_of_week, channels, usage_limit, per_customer_limit, stackable, priority,
     auto_apply, is_active, created_by)
  VALUES ('ZZ diagnostic test', NULL, NULL, 'discount', 'percent', 10, 'item', 1, 1,
     100, NULL, 0, NULL, '2026-11-07T19:02', '2026-11-23T19:02',
     NULL, NULL, '[]', '["retail_pos"]', NULL, NULL, 0, 0,
     1, 1, (SELECT id FROM users ORDER BY id LIMIT 1))
  RETURNING id INTO pid;
  INSERT INTO promotion_targets (promotion_id, target_type, target_id) VALUES (pid, 'item', 1);
  RAISE EXCEPTION 'TEST OK - offer insert works (rolled back, nothing saved). id would be %', pid;
END $$;

RESET ROLE;
