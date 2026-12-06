/**
 * Retail loyalty points — a reward program, deliberately NOT a financial
 * liability account (spec explicit: never post points to Store Credit
 * Liability, or any GL account at all). An immutable
 * `loyalty_transactions` ledger is the source of truth; `customers.
 * loyalty_points_balance` is a locking/fast-read cache only, exactly the
 * same pattern lib/retail-store-credit.js already established for store
 * credit — every write updates both in the same transaction.
 *
 * ── WHY REDEMPTION IS A DISCOUNT, NOT A "PAYMENT METHOD" ──────────────────
 * Store credit redemption is a real liability settling itself — it needs its
 * own Dr 2030 journal leg. Loyalty points have no such liability: redeeming
 * them is economically identical to the business giving a discount (it
 * forgoes revenue, nothing is "paid" from anywhere). So redemption is wired
 * into lib/retail-sales.js exactly like the header discount_amount — it
 * reduces the sale total BEFORE payment allocation, with no separate
 * payment row and no separate journal leg. This keeps the two concepts
 * (spec §15) structurally impossible to confuse: store credit is money the
 * business owes; loyalty points are a reward the business may choose to
 * give away.
 *
 * ── EARNING POLICY (documented, not silently assumed) ──────────────────────
 * Points are earned on the NET amount after discount, EXCLUDING tax — tax
 * collected is never the business's revenue, so it is never a basis for a
 * reward. Rate is configurable via system_settings
 * (loyalty_earn_rate_amount = Rs per 1 point, default 100). Tier multipliers
 * apply on top of that rate when the customer qualifies by lifetime spend.
 * When the program is disabled, neither earn nor redeem runs.
 *
 * ── RETURNS ─────────────────────────────────────────────────────────────
 * Returning merchandise reverses the proportionate share of points EARNED
 * on that original sale (refund value / original sale's post-discount
 * subtotal), written as a REVERSAL transaction, clamped so a customer's
 * balance is never driven negative by a return (if they already spent the
 * points elsewhere — a documented limitation, not silently wrong).
 * A full refund also restores points that were redeemed on that same sale.
 */

import { ensureSqliteTable } from '@/lib/db/ensure-sqlite-table.js';
import { ensureColumn } from '@/lib/db/schema-helpers.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export const TRANSACTION_TYPES = ['EARN', 'REDEEM', 'ADJUSTMENT', 'EXPIRY', 'REVERSAL'];
export async function ensureLoyaltySettingsAudit(db) {
  await ensureSqliteTable(db, `CREATE TABLE IF NOT EXISTS retail_loyalty_settings_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,old_value TEXT NOT NULL,new_value TEXT NOT NULL,
    actor_id INTEGER,changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
}
export const DEFAULT_TIERS = [
  { name: 'STANDARD', threshold: 0, multiplier: 1 },
  { name: 'SILVER', threshold: 20000, multiplier: 1.25 },
  { name: 'GOLD', threshold: 50000, multiplier: 1.5 },
  { name: 'VIP', threshold: 150000, multiplier: 2 },
];

export function normalizeLoyaltyTiers(input) {
  const source = Array.isArray(input) && input.length ? input : DEFAULT_TIERS;
  const tiers = source.map((tier, index) => ({
    name: String(tier?.name || DEFAULT_TIERS[index]?.name || `TIER_${index + 1}`).trim().toUpperCase().slice(0, 24) || `TIER_${index + 1}`,
    threshold: Math.max(0, Number(tier?.threshold) || 0),
    multiplier: Math.max(1, Number(tier?.multiplier) || 1),
  }));
  if (tiers.length < 2 || tiers.length > 6) throw bad('Keep between 2 and 6 loyalty tiers.');
  if (tiers[0].threshold !== 0) throw bad('The first tier threshold must be 0.');
  for (let i = 1; i < tiers.length; i += 1) {
    if (tiers[i].threshold <= tiers[i - 1].threshold) throw bad('Tier thresholds must increase with each tier.');
  }
  const names = new Set(tiers.map((tier) => tier.name));
  if (names.size !== tiers.length) throw bad('Each tier needs a unique name.');
  return tiers;
}

export async function ensureRetailLoyaltySchema(db) {
  await ensureColumn(db, 'customers', 'loyalty_points_balance', 'NUMERIC(14,2) NOT NULL DEFAULT 0');
  await ensureColumn(db, 'customers', 'loyalty_tier_override', 'TEXT');
  await ensureSqliteTable(db, `CREATE TABLE IF NOT EXISTS loyalty_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    points NUMERIC(14,2) NOT NULL,
    balance_after NUMERIC(14,2) NOT NULL,
    source_type TEXT,
    source_id INTEGER,
    reason TEXT,
    created_by INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
}

async function getSetting(db, key, fallback) {
  const row = await db.get(`SELECT setting_value FROM system_settings WHERE setting_key = ?`, [key]);
  return row?.setting_value != null ? row.setting_value : fallback;
}

function parseTiers(raw) {
  if (!raw) return DEFAULT_TIERS;
  try { return normalizeLoyaltyTiers(JSON.parse(raw)); }
  catch { return DEFAULT_TIERS; }
}

/** Rs per point earned, points per Rs redeemed, and the tier thresholds. */
export async function getLoyaltySettings(db) {
  const earnRateAmount = Number(await getSetting(db, 'loyalty_earn_rate_amount', '100')) || 100;
  const pointsPerCurrency = Number(await getSetting(db, 'loyalty_points_per_currency', '10')) || 10;
  const redeemMaxPercent = Number(await getSetting(db, 'loyalty_redeem_max_percent', '100')) || 100;
  const enabled = String(await getSetting(db, 'loyalty_enabled', '1')) !== '0';
  const tiers = parseTiers(await getSetting(db, 'loyalty_tiers', ''));
  return { earnRateAmount, pointsPerCurrency, redeemMaxPercent, enabled, tiers };
}

export async function lifetimeLoyaltySpend(db, customerId) {
  const row = await db.get(
    `SELECT COALESCE(SUM(grand_total), 0) AS lifetime FROM retail_sales WHERE customer_id = ? AND status = 'COMPLETED'`,
    [customerId]
  );
  return Number(row?.lifetime || 0);
}

function tierFromSpend(tiers, spent) {
  let tier = tiers[0];
  for (const entry of tiers) if (Number(spent) >= entry.threshold) tier = entry;
  return tier;
}

/** Tier is manual-override-first, else computed from completed retail lifetime spend. */
export async function getCustomerTier(db, customerId, { settings = null, spent = null } = {}) {
  const rules = settings || await getLoyaltySettings(db);
  const customer = await db.get(`SELECT loyalty_tier_override FROM customers WHERE id = ?`, [customerId]);
  if (!customer) return null;
  if (customer.loyalty_tier_override) return customer.loyalty_tier_override;
  const lifetime = spent == null ? await lifetimeLoyaltySpend(db, customerId) : Number(spent);
  return tierFromSpend(rules.tiers, lifetime).name;
}

export async function getCustomerTierDetails(db, customerId) {
  const settings = await getLoyaltySettings(db);
  const customer = await db.get(`SELECT loyalty_tier_override FROM customers WHERE id = ?`, [customerId]);
  if (!customer) return null;
  const spent = await lifetimeLoyaltySpend(db, customerId);
  const current = customer.loyalty_tier_override
    ? (settings.tiers.find((tier) => tier.name === customer.loyalty_tier_override) || { name: customer.loyalty_tier_override, threshold: 0, multiplier: 1 })
    : tierFromSpend(settings.tiers, spent);
  const index = Math.max(0, settings.tiers.findIndex((tier) => tier.name === current.name));
  const next = settings.tiers[index + 1] || null;
  return {
    name: current.name,
    multiplier: Number(current.multiplier) || 1,
    override: !!customer.loyalty_tier_override,
    lifetime_spend: round2(spent),
    next_tier: next?.name || null,
    next_threshold: next ? Number(next.threshold) : null,
    progress_to_next: next ? Math.min(100, round2((spent / Number(next.threshold)) * 100)) : 100,
  };
}

async function lockCustomer(db, customerId) {
  const lock = db.driver === 'postgres' ? ' FOR UPDATE' : '';
  const row = await db.get(`SELECT id, loyalty_points_balance FROM customers WHERE id = ?${lock}`, [customerId]);
  if (!row) throw bad('Customer not found.', 404);
  return row;
}

async function writeTransaction(db, { customerId, type, points, newBalance, sourceType, sourceId, reason, createdBy }) {
  await db.run(`UPDATE customers SET loyalty_points_balance = ? WHERE id = ?`, [newBalance, customerId]);
  await db.run(
    `INSERT INTO loyalty_transactions (customer_id, type, points, balance_after, source_type, source_id, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [customerId, type, points, newBalance, sourceType || null, sourceId || null, reason || null, createdBy || null]
  );
}

export async function getLoyaltyBalance(db, customerId) {
  await ensureRetailLoyaltySchema(db);
  const row = await db.get(`SELECT loyalty_points_balance FROM customers WHERE id = ?`, [customerId]);
  return round2(row?.loyalty_points_balance);
}

export async function listLoyaltyTransactions(db, customerId, { limit = 100 } = {}) {
  await ensureRetailLoyaltySchema(db);
  return db.all(`SELECT * FROM loyalty_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT ?`, [customerId, Math.min(500, Math.max(1, Number(limit) || 100))]);
}

/** How many points a NET (post-discount, pre-tax) sale amount would earn. */
export async function estimateEarnedPoints(db, netAmount, { customerId = null } = {}) {
  const settings = await getLoyaltySettings(db);
  if (!settings.enabled) return 0;
  let multiplier = 1;
  if (customerId) {
    const tierName = await getCustomerTier(db, customerId, { settings });
    const tier = settings.tiers.find((entry) => entry.name === tierName);
    multiplier = Number(tier?.multiplier) || 1;
  }
  return Math.floor((Math.max(0, Number(netAmount) || 0) / settings.earnRateAmount) * multiplier);
}

/** Idempotent by (source_type, source_id) — a checkout replay never earns points twice. */
export async function earnPointsForSale(db, { customerId, netAmount, sourceType = 'retail_sale', sourceId, createdBy = null }) {
  if (!customerId) return null;
  await ensureRetailLoyaltySchema(db);
  const settings = await getLoyaltySettings(db);
  if (!settings.enabled) return null;
  const existing = await db.get(`SELECT id FROM loyalty_transactions WHERE type = 'EARN' AND source_type = ? AND source_id = ?`, [sourceType, sourceId]);
  if (existing) return null;
  const points = await estimateEarnedPoints(db, netAmount, { customerId });
  if (points <= 0) return null;
  const customer = await lockCustomer(db, customerId);
  const newBalance = round2(Number(customer.loyalty_points_balance) + points);
  await writeTransaction(db, { customerId, type: 'EARN', points, newBalance, sourceType, sourceId, reason: 'Sale reward', createdBy });
  return { points, balance: newBalance };
}

/** Validates balance + configured max-redemption cap; returns points actually usable and their currency value. */
export async function quoteRedemption(db, { customerId, points, saleTotal }) {
  await ensureRetailLoyaltySchema(db);
  const requested = Math.max(0, Math.floor(Number(points) || 0));
  if (requested <= 0) return { points: 0, value: 0 };
  const settings = await getLoyaltySettings(db);
  if (!settings.enabled) throw bad('Loyalty redemption is currently disabled.', 409);
  const customer = await db.get(`SELECT loyalty_points_balance FROM customers WHERE id = ?`, [customerId]);
  if (!customer) throw bad('Customer not found.', 404);
  if (requested > Number(customer.loyalty_points_balance) + 0.005) throw bad(`Only ${round2(customer.loyalty_points_balance)} points available.`, 409);
  const rate = settings.pointsPerCurrency;
  let value = round2(requested / rate);
  const cap = round2(Number(saleTotal || 0) * settings.redeemMaxPercent / 100);
  let usable = requested;
  if (value > cap + 0.0005) {
    value = Math.max(0, cap);
    usable = Math.floor(value * rate);
    value = round2(usable / rate);
  }
  return { points: usable, value, requested, capped: usable < requested };
}

/** Ledger + balance only — the caller (checkoutSale) already folded `value` into the sale's discount total. */
export async function redeemPoints(db, { customerId, points, sourceType = 'retail_sale', sourceId, reason = null, createdBy = null }) {
  const requested = Math.max(0, Math.floor(Number(points) || 0));
  if (requested <= 0) return null;
  await ensureRetailLoyaltySchema(db);
  const settings = await getLoyaltySettings(db);
  if (!settings.enabled) throw bad('Loyalty redemption is currently disabled.', 409);
  const customer = await lockCustomer(db, customerId);
  const available = Number(customer.loyalty_points_balance);
  if (requested > available + 0.005) throw bad(`Only ${round2(available)} points available.`, 409);
  const newBalance = round2(available - requested);
  await writeTransaction(db, { customerId, type: 'REDEEM', points: -requested, newBalance, sourceType, sourceId, reason: reason || 'Redeemed at checkout', createdBy });
  return { points: requested, balance: newBalance };
}

/** Manual correction — always requires a reason. */
export async function adjustLoyaltyPoints(db, { customerId, points, reason, createdBy = null }) {
  const delta = Math.round(Number(points) || 0);
  if (!delta) throw bad('Adjustment cannot be zero.');
  if (!String(reason || '').trim()) throw bad('A reason is required for a loyalty adjustment.');
  await ensureRetailLoyaltySchema(db);
  return db.transaction(async (tx) => {
    const customer = await lockCustomer(tx, customerId);
    const newBalance = round2(Number(customer.loyalty_points_balance) + delta);
    if (newBalance < -0.005) throw bad('Adjustment would make the points balance negative.', 409);
    await writeTransaction(tx, { customerId, type: 'ADJUSTMENT', points: delta, newBalance, sourceType: 'manual_adjustment', reason, createdBy });
    return { points: delta, balance: newBalance };
  });
}

export async function setCustomerTierOverride(db, { customerId, tier = null, reason, createdBy = null }) {
  await ensureRetailLoyaltySchema(db);
  const settings = await getLoyaltySettings(db);
  const next = tier == null || tier === '' ? null : String(tier).trim().toUpperCase();
  if (next && !settings.tiers.some((entry) => entry.name === next)) throw bad('Choose a valid loyalty tier.');
  if (!String(reason || '').trim()) throw bad('A reason is required to change the loyalty tier.');
  const customer = await db.get(`SELECT id, loyalty_tier_override FROM customers WHERE id = ?`, [customerId]);
  if (!customer) throw bad('Customer not found.', 404);
  await db.run(`UPDATE customers SET loyalty_tier_override = ? WHERE id = ?`, [next, customerId]);
  return { previous: customer.loyalty_tier_override || null, tier: next, reason: String(reason).trim(), actor_id: createdBy };
}

/**
 * Reverses the proportionate share of points earned on `originalSaleId`.
 * A full refund also restores points redeemed on that sale.
 */
export async function reversePointsForReturn(db, { customerId, originalSaleId, originalSubtotal, refundAmount, createdBy = null }) {
  if (!customerId || !(refundAmount > 0) || !(originalSubtotal > 0)) return null;
  await ensureRetailLoyaltySchema(db);
  const earned = await db.get(
    `SELECT COALESCE(SUM(points), 0) AS total FROM loyalty_transactions WHERE type = 'EARN' AND source_type = 'retail_sale' AND source_id = ?`,
    [originalSaleId]
  );
  const earnedPoints = Number(earned?.total || 0);
  const alreadyReversed = await db.get(
    `SELECT COALESCE(SUM(-points), 0) AS total FROM loyalty_transactions WHERE type = 'REVERSAL' AND source_type = 'retail_sale' AND source_id = ?`,
    [originalSaleId]
  );
  const remainingReversible = Math.max(0, earnedPoints - Number(alreadyReversed?.total || 0));
  const proportion = Math.min(1, Number(refundAmount) / Number(originalSubtotal));
  const wanted = remainingReversible > 0 ? Math.min(remainingReversible, Math.round(earnedPoints * proportion)) : 0;

  const customer = await lockCustomer(db, customerId);
  let available = Number(customer.loyalty_points_balance);
  let reversed = 0;
  if (wanted > 0) {
    const toReverse = Math.min(wanted, Math.max(0, available));
    if (toReverse > 0) {
      available = round2(available - toReverse);
      await writeTransaction(db, {
        customerId, type: 'REVERSAL', points: -toReverse, newBalance: available, sourceType: 'retail_sale', sourceId: originalSaleId,
        reason: 'Return — proportionate points reversal', createdBy,
      });
      reversed = toReverse;
    }
  }

  let restored = 0;
  if (proportion >= 0.999) {
    const redeemed = await db.get(
      `SELECT COALESCE(SUM(-points), 0) AS total FROM loyalty_transactions WHERE type = 'REDEEM' AND source_type = 'retail_sale' AND source_id = ?`,
      [originalSaleId]
    );
    const alreadyRestored = await db.get(
      `SELECT COALESCE(SUM(points), 0) AS total FROM loyalty_transactions WHERE type = 'ADJUSTMENT' AND source_type = 'retail_sale_restore' AND source_id = ?`,
      [originalSaleId]
    );
    const toRestore = Math.max(0, Number(redeemed?.total || 0) - Number(alreadyRestored?.total || 0));
    if (toRestore > 0) {
      available = round2(available + toRestore);
      await writeTransaction(db, {
        customerId, type: 'ADJUSTMENT', points: toRestore, newBalance: available, sourceType: 'retail_sale_restore', sourceId: originalSaleId,
        reason: 'Full return — restored redeemed points', createdBy,
      });
      restored = toRestore;
    }
  }

  if (!reversed && !restored) return null;
  return { points: reversed, restored, balance: available };
}
