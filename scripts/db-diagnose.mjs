/**
 * Production diagnosis: runs the app's REAL offer-create route and checkout
 * against the real database as the app's own DB user, inside transactions that
 * are always ROLLED BACK — nothing is saved. Prints the raw error the UI hides.
 *
 * Usage (server terminal, in the app folder):  npm run db:diagnose
 * Optional: npm run db:diagnose -- <held sale id>
 */
import { imp, db, Database, showError, inTransaction } from './app-runtime.mjs';

const { ensureRetailSalesSchema, quoteRetailSale, checkoutSale } = await imp('lib/retail-sales.js');
const { ensureRetailPromotionSchema } = await imp('lib/retail-promotions.js');

async function dryRun(label, fn) {
  console.log(`\n=== ${label} (rolled back, nothing saved) ===`);
  const r = await inTransaction(fn);
  if (r.ok) console.log('  OK:', r.value); else showError(r.error);
}

try {
  const who = await db.get(`SELECT current_user AS db_user, current_database() AS db, version() AS v`);
  console.log(`Connected as ${who.db_user} to ${who.db}\n${who.v}`);

  // Warm-up exactly like a normal request does (outside a transaction), so a
  // swallowed ALTER failure can't poison the dry-run transactions below.
  for (const [name, f] of [['ensureRetailSalesSchema', ensureRetailSalesSchema], ['ensureRetailPromotionSchema', ensureRetailPromotionSchema]]) {
    try { await f(db); } catch (e) { console.log(`\n${name} failed:`); showError(e); }
  }

  console.log('\n=== Id counters behind existing ids (empty = fine) ===');
  const seq = await db.all(`
    SELECT * FROM (
      SELECT c.table_name, s.sequencename,
             CASE WHEN s.last_value IS NULL THEN s.start_value ELSE s.last_value + s.increment_by END AS next_id,
             (xpath('/row/m/text()', query_to_xml(format('SELECT max(%I) AS m FROM public.%I', c.column_name, c.table_name), false, true, '')))[1]::text::bigint AS max_id
      FROM information_schema.columns c
      JOIN pg_sequences s ON s.schemaname = 'public'
       AND format('%I.%I', 'public', s.sequencename) = pg_get_serial_sequence(format('public.%I', c.table_name), c.column_name)
      WHERE c.table_schema = 'public'
    ) x WHERE max_id IS NOT NULL AND next_id <= max_id ORDER BY table_name`);
  if (seq.length) console.table(seq); else console.log('  none');

  const admin = await db.get(`SELECT id, role FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1`)
    || await db.get(`SELECT id, role FROM users ORDER BY id LIMIT 1`);
  globalThis.__diagUser = { id: admin?.id, role: 'admin' };

  const { POST: createPromotion } = await imp('app/api/admin/retail-promotions/route.js');
  const promoCase = async (body) => {
    const res = await createPromotion(new Request('http://diag/', { method: 'POST', body: JSON.stringify(body) }));
    return `${res.status} ${JSON.stringify(await res.json())}`;
  };
  const anyProduct = await db.get(`SELECT id FROM products ORDER BY id LIMIT 1`);
  await dryRun('Create offer: 10% off whole bill', () => promoCase({ name: 'ZZ diag order', offer_type: 'discount', discount_type: 'percent', discount_value: 10, scope: 'order', auto_apply: true }));
  await dryRun('Create offer: 10% off one product', () => promoCase({ name: 'ZZ diag item', offer_type: 'discount', discount_type: 'percent', discount_value: 10, scope: 'item', target_ids: [anyProduct?.id || 1], auto_apply: true }));

  const wanted = Number(process.argv[2]) || null;
  const held = wanted
    ? await db.get(`SELECT * FROM retail_sales WHERE id = ?`, [wanted])
    : await db.get(`SELECT * FROM retail_sales WHERE status = 'HELD' ORDER BY id DESC LIMIT 1`);
  if (!held) {
    console.log('\nNo held sale to test checkout with.');
  } else {
    const lines = (await db.all(`SELECT * FROM retail_sale_lines WHERE retail_sale_id = ? ORDER BY id`, [held.id])).map((l) => ({
      variant_id: l.variant_id, quantity: Number(l.quantity), unit_price: Number(l.unit_price),
      manual_discount_amount: 0, price_overridden: false, serial_numbers: JSON.parse(l.serial_numbers_json || '[]'),
    }));
    await dryRun(`Checkout held sale #${held.id} (${lines.length} lines), paid in cash`, async () => {
      // Shop may be closed while we test: pin the sale to the open business day
      // (inside the rolled-back transaction) so checkout gets past the session gate.
      const day = await db.get(`SELECT id FROM business_days WHERE status = 'open' ORDER BY id DESC LIMIT 1`);
      if (day && !held.business_day_id) await db.run(`UPDATE retail_sales SET business_day_id = ? WHERE id = ?`, [day.id, held.id]);
      const quote = await quoteRetailSale(db, { lines, customer_id: held.customer_id });
      const total = Number(quote.total);
      const sale = await checkoutSale(db, held.id, {
        payments: [{ method: 'cash', amount: total, cash_tendered: total }], lines, customerId: held.customer_id,
        cashierId: held.cashier_id || admin?.id, idempotencyKey: `diagnose-${Date.now()}`,
        discountApproval: { approverId: null, limitPercent: 100 },
      });
      return `would complete as ${sale?.sale_number}, total ${total}`;
    });
  }
} catch (e) {
  showError(e);
} finally {
  await Database.close?.();
  process.exit(0);
}
