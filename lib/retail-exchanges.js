/**
 * Exchange = a CUSTOMER RETURN (lib/retail-returns.js) plus a NEW RETAIL SALE
 * (lib/retail-sales.js), linked by a retail_exchanges row — never a variant_id
 * swap on the original sale. Both halves are posted through the exact same,
 * already-tested functions everything else uses; this file only orchestrates.
 *
 * ── WHY TWO OPERATIONS, NOT ONE TRANSACTION ────────────────────────────────
 * Spec §41 explicitly permits this: "if the replacement sale fails due to
 * stock, do not leave half an exchange posted UNLESS the workflow explicitly
 * separates return and later purchase." This workflow does separate them,
 * deliberately: postReturn() and checkoutSale() are each independently
 * atomic (their own db.transaction()), and combining them into one nested
 * transaction would mean either reimplementing both bodies inline (high risk
 * of subtly diverging from the already-tested logic) or teaching the DB
 * wrapper savepoints it doesn't have. If the return succeeds and the
 * replacement sale then fails (e.g. the replacement went out of stock a
 * second ago), the customer is left with a real, POSTED return — not a
 * corrupted half-state.
 *
 * ── THE CLEARING MECHANISM ──────────────────────────────────────────────
 * The return is refunded through a "bridge" the replacement sale then pays
 * with, chosen by what should happen to any value left over:
 *   - store_credit (customer on the sale, keeps the change as credit): the
 *     return issues real Store Credit Liability and the replacement redeems
 *     what it needs; the rest stays on the customer's account. If the
 *     replacement fails, the customer holds real, usable credit.
 *   - cash (walk-in, or the customer wants the change back): the return pays
 *     cash out and the replacement takes cash in, so the drawer only moves by
 *     the difference the cashier actually hands over or collects.
 */

import { ensureSqliteTable } from '@/lib/db/ensure-sqlite-table.js';
import { ensureRetailReturnsSchema, createReturn, postReturn, getReturn } from '@/lib/retail-returns.js';
import { ensureRetailSalesSchema, holdSale, checkoutSale, cancelHeldSale, getRetailSale } from '@/lib/retail-sales.js';
import { getDefaultLocation } from '@/lib/retail-inventory.js';
import { nextDocumentNumber, ensureDocumentNumberSchema } from '@/lib/document-numbers.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export async function ensureRetailExchangesSchema(db) {
  await ensureRetailReturnsSchema(db);
  await ensureRetailSalesSchema(db);
  await ensureDocumentNumberSchema(db);
  await ensureSqliteTable(db, `CREATE TABLE IF NOT EXISTS retail_exchanges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exchange_number TEXT UNIQUE,
    return_id INTEGER NOT NULL,
    new_sale_id INTEGER NOT NULL,
    difference_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    settlement_method TEXT,
    created_by INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
}

/**
 * @param {object} opts
 * @param {number} opts.originalSaleId     the exchange stays with that sale's customer, or walk-in.
 * @param {Array}  opts.returnLines         same shape as createReturn()'s `lines`.
 * @param {Array}  opts.newSaleLines        same shape as holdSale()'s `lines` — priced at CURRENT price/tax/FEFO/COGS, deliberately not the old item's historical price.
 * @param {string} [opts.differenceBack]    'store_credit' | 'cash': the bridge, and where leftover value goes. Walk-in is always cash.
 * @param {string} [opts.settlementMethod]  how any amount owed BEYOND the return credit is paid ('cash'|'online'|'credit').
 * @param {number} [opts.cashTendered]      for a cash settlement.
 * @param {object} [opts.approval]          passed to postReturn(); offset by the replacement total.
 */
export async function postExchange(db, opts) {
  const {
    originalSaleId, cashierId = null, businessDayId = null,
    returnLines = [], newSaleLines = [], reason = null,
    settlementMethod = 'cash', cashTendered = null, allowNonResellable = false, allowCredit = false,
    idempotencyKey = null, approval = null,
  } = opts;
  if (!returnLines.length) throw bad('Select at least one item to return.', 400);
  if (!newSaleLines.length) throw bad('Select at least one replacement item.', 400);
  await ensureRetailExchangesSchema(db);
  const original = await db.get('SELECT customer_id FROM retail_sales WHERE id = ?', [originalSaleId]);
  if (!original) throw bad('Sale not found.', 404);
  // Never a caller-supplied customer: credit must stay on the sale's own account.
  const customerId = original.customer_id || null;
  const bridge = customerId ? (opts.differenceBack || 'store_credit') : 'cash';
  if (!['store_credit', 'cash'].includes(bridge)) throw bad('Give the difference back as cash or store credit.', 400);

  // Idempotent by exchange, not just by its two halves — a replay must not
  // create a second return+sale pair even if called again with the same key.
  if (idempotencyKey) {
    const existing = await db.get(`SELECT id FROM retail_exchanges WHERE exchange_number = ?`, [idempotencyKey]);
    if (existing) return getExchange(db, existing.id);
  }

  // Held first (no stock moves yet) so its total is known for the approval check.
  const location = await getDefaultLocation(db);
  const held = await holdSale(db, { locationId: location.id, customerId, cashierId, lines: newSaleLines });
  const newSaleTotal = Number(held.grand_total);

  // --- Step 1: the return, refunded through the bridge ---
  const returnKey = idempotencyKey ? `${idempotencyKey}:return` : null;
  let ret;
  try {
    const priorReturn = returnKey ? await db.get("SELECT id FROM retail_returns WHERE idempotency_key=? AND status='POSTED'", [returnKey]) : null;
    ret = priorReturn ? await getReturn(db, priorReturn.id) : await createReturn(db, {
      original_sale_id: originalSaleId, cashierId, reason: reason || 'Exchange', lines: returnLines,
    });
    ret = await postReturn(db, ret.id, {
      postedBy: cashierId, businessDayId, refundMethod: bridge, allowNonResellable, idempotencyKey: returnKey,
      approval: approval && { ...approval, offset: newSaleTotal },
    });
  } catch (err) {
    await cancelHeldSale(db, held.id).catch(() => {});
    throw err;
  }
  const returnCredit = Number(ret.refund_total);

  // --- Step 2: the replacement sale, at CURRENT pricing ---
  const applied = round2(Math.min(returnCredit, newSaleTotal));
  const remaining = round2(newSaleTotal - applied);
  const payments = [];
  if (bridge === 'cash' && settlementMethod === 'cash') {
    // One cash line: the bridged refund plus whatever extra the customer hands over.
    const tendered = round2(applied + (remaining > 0.005 ? Number(cashTendered ?? remaining) : 0));
    payments.push({ method: 'cash', amount: newSaleTotal, cash_tendered: tendered });
  } else {
    if (applied > 0.005) payments.push({ method: bridge, amount: applied, cash_tendered: bridge === 'cash' ? applied : undefined });
    if (remaining > 0.005) payments.push({ method: settlementMethod, amount: remaining, cash_tendered: settlementMethod === 'cash' ? (cashTendered ?? remaining) : undefined });
  }

  let sale;
  try {
    sale = await checkoutSale(db, held.id, {
      payments, cashierId, customerId, allowCredit,
      idempotencyKey: idempotencyKey ? `${idempotencyKey}:replacement` : null,
    });
  } catch (err) {
    // The return already posted and stands on its own. Clear the abandoned
    // cart and say plainly where the customer's money is.
    await cancelHeldSale(db, held.id).catch(() => {});
    const where = bridge === 'cash' ? `Rs ${returnCredit} was refunded in cash` : `The customer has Rs ${returnCredit} in store credit`;
    throw Object.assign(
      new Error(`Return ${ret.return_number} posted, but the replacement sale failed: ${err.message}. ${where}.`),
      { status: err.status || 409, returnId: ret.id, returnNumber: ret.return_number, storeCreditIssued: bridge === 'store_credit' ? returnCredit : 0, cashRefunded: bridge === 'cash' ? returnCredit : 0 }
    );
  }

  const exchangeNumber = idempotencyKey || await nextDocumentNumber(db, { type: 'retail_exchange', prefix: 'EX' });
  const leftover = applied < returnCredit - 0.005 ? (bridge === 'cash' ? 'cash_back' : 'store_credit_retained') : 'none';
  const result = await db.run(
    `INSERT INTO retail_exchanges (exchange_number, return_id, new_sale_id, difference_amount, settlement_method, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [exchangeNumber, ret.id, sale.id, round2(newSaleTotal - returnCredit), remaining > 0.005 ? settlementMethod : leftover, cashierId]
  );
  return getExchange(db, result.lastInsertRowid);
}

export async function getExchange(db, id) {
  const row = await db.get(`SELECT * FROM retail_exchanges WHERE id = ?`, [id]);
  if (!row) return null;
  const ret = await getReturn(db, row.return_id);
  const sale = await getRetailSale(db, row.new_sale_id);
  return { ...row, return: ret, newSale: sale };
}

export async function listExchanges(db, { limit = 200 } = {}) {
  await ensureRetailExchangesSchema(db);
  return db.all(`SELECT e.*, r.return_number, r.original_sale_id, r.refund_total, os.sale_number AS original_sale_number, ns.sale_number AS new_sale_number, ns.grand_total AS new_sale_total
       FROM retail_exchanges e JOIN retail_returns r ON r.id = e.return_id
       LEFT JOIN retail_sales os ON os.id = r.original_sale_id LEFT JOIN retail_sales ns ON ns.id = e.new_sale_id
      ORDER BY e.id DESC LIMIT ?`, [Math.min(500, Math.max(1, Number(limit) || 200))]);
}
