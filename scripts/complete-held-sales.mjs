/**
 * Complete HELD sales as sales on the day they were held, using the app's own
 * checkout (stock, ledger, invoice number, payments all posted the normal way).
 * Each sale is then back-dated to its held date: business day, completed_at,
 * ledger entry date, payment and stock-movement timestamps.
 *
 *   npm run sales:complete-held                      preview only, nothing saved
 *   npm run sales:complete-held -- --commit          save all
 *   npm run sales:complete-held -- --commit --only=493,495 --method=online
 *
 * --method: cash (default) | online | bank | card | esewa | khalti | fonepay | qr
 * Each sale is its own transaction: one failing never blocks the others.
 */
import { imp, db, Database, showError, inTransaction } from './app-runtime.mjs';

const { ensureRetailSalesSchema, quoteRetailSale, checkoutSale } = await imp('lib/retail-sales.js');
const { ensureBusinessDaySchema, businessDayIdForCalendarDate } = await imp('lib/business-days.js');

const args = process.argv.slice(2);
const commit = args.includes('--commit');
const method = (args.find((a) => a.startsWith('--method='))?.split('=')[1] || 'cash').toLowerCase();
const only = (args.find((a) => a.startsWith('--only='))?.split('=')[1] || '').split(',').map(Number).filter(Boolean);
// Credit / store credit need a customer account and limits; not for a bulk close.
const METHODS = ['cash', 'online', 'bank', 'bank_transfer', 'card', 'cheque', 'esewa', 'khalti', 'fonepay', 'qr'];
if (!METHODS.includes(method)) {
  console.error(`--method must be one of: ${METHODS.join(', ')}`);
  process.exit(1);
}

try {
  await ensureRetailSalesSchema(db);
  await ensureBusinessDaySchema(db);
  const admin = await db.get(`SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1`);

  const held = (await db.all(
    `SELECT id, CAST(held_at AS TEXT) AS held_at, grand_total, discount_amount, discount_reason, customer_id, cashier_id
     FROM retail_sales WHERE status = 'HELD' ORDER BY held_at, id`
  )).filter((s) => !only.length || only.includes(Number(s.id)));

  console.log(`${commit ? 'COMMIT' : 'PREVIEW (nothing saved)'} — ${held.length} held sale(s), paid by ${method}\n`);
  const results = [];

  for (const s of held) {
    const date = String(s.held_at).slice(0, 10);
    const r = await inTransaction(async () => {
      const dayId = await businessDayIdForCalendarDate(db, date, { note: 'Historical day created to complete held sales.' });
      await db.run(`UPDATE retail_sales SET business_day_id = ? WHERE id = ?`, [dayId, s.id]);

      const saleLines = await db.all(`SELECT * FROM retail_sale_lines WHERE retail_sale_id = ? ORDER BY id`, [s.id]);
      const lines = saleLines.map((l) => ({
        variant_id: l.variant_id, quantity: Number(l.quantity), unit_price: Number(l.unit_price),
        manual_discount_amount: 0, price_overridden: false, serial_numbers: JSON.parse(l.serial_numbers_json || '[]'),
      }));
      const discount = Number(s.discount_amount) || 0;
      const quote = await quoteRetailSale(db, { lines, customer_id: s.customer_id, discount_amount: discount }, { allowDiscount: true });
      const problems = [...(quote.conflicts || []), ...(quote.stock_conflicts || []).map((c) => `${c.product_name}: ${c.requested} needed, ${c.available} in stock`)];
      if (problems.length) throw new Error(problems.join('; '));

      const total = Number(quote.total);
      const sale = await checkoutSale(db, s.id, {
        payments: [{ method, amount: total, ...(method === 'cash' ? { cash_tendered: total } : {}) }],
        lines, customerId: s.customer_id, cashierId: s.cashier_id || admin?.id,
        discountAmount: discount, discountReason: s.discount_reason || 'Held sale closed later', allowDiscount: true,
        discountApproval: { approverId: admin?.id, limitPercent: 100 },
        idempotencyKey: `held-close-${s.id}`,
      });

      // Back-date everything the checkout stamped with "now" to the held moment.
      await db.run(`UPDATE retail_sales SET completed_at = held_at, updated_at = held_at WHERE id = ?`, [s.id]);
      await db.run(`UPDATE retail_sale_payments SET created_at = (SELECT held_at FROM retail_sales WHERE id = ?) WHERE retail_sale_id = ?`, [s.id, s.id]);
      await db.run(`UPDATE journal_entries SET entry_date = ? WHERE source_type = 'retail_sale' AND source_id = ?`, [date, s.id]);
      await db.run(
        `UPDATE inventory_movements SET created_at = (SELECT held_at FROM retail_sales WHERE id = ?)
         WHERE reference_type = 'retail_sale_line' AND reference_id IN (SELECT id FROM retail_sale_lines WHERE retail_sale_id = ?)`,
        [s.id, s.id]
      );
      return { invoice: sale?.sale_number, total, dayId };
    }, { commit });

    results.push({
      held_sale: s.id, held_on: String(s.held_at).slice(0, 16), held_total: Number(s.grand_total),
      new_total: r.ok ? r.value.total : '-', invoice: r.ok ? r.value.invoice : '-', business_day: r.ok ? r.value.dayId : '-',
      result: r.ok ? (commit ? 'SAVED' : 'ok') : `FAILED: ${r.error?.message}`,
    });
    if (!r.ok) { console.log(`Sale #${s.id}:`); showError(r.error); }
  }

  console.table(results);
  if (!commit) console.log('\nPreview only. Check new_total matches what the customer paid, then rerun with --commit.');
} catch (e) {
  showError(e);
} finally {
  await Database.close?.();
  process.exit(0);
}
