import { NextResponse } from 'next/server';
import Database from '@/lib/db/index.js';
import { requireAuth, handleRouteError } from '@/lib/api-guard.js';
import { getLoyaltySettings, ensureLoyaltySettingsAudit, ensureRetailLoyaltySchema, normalizeLoyaltyTiers } from '@/lib/retail-loyalty.js';

export async function GET(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin'] });
    if (auth.error) return auth.error;
    const db = Database.getInstance();
    await ensureRetailLoyaltySchema(db);
    await ensureLoyaltySettingsAudit(db);
    const settings = await getLoyaltySettings(db);
    const audit = await db.all(
      `SELECT a.id,a.changed_at,a.old_value,a.new_value,u.full_name AS actor_name
       FROM retail_loyalty_settings_audit a LEFT JOIN users u ON u.id=a.actor_id
       ORDER BY a.id DESC LIMIT 8`
    ).catch(() => []);
    const stats = await db.get(`SELECT
      COALESCE((SELECT COUNT(*) FROM customers WHERE loyalty_points_balance > 0),0) AS members_with_points,
      COALESCE((SELECT SUM(loyalty_points_balance) FROM customers),0) AS points_outstanding,
      COALESCE((SELECT SUM(points) FROM loyalty_transactions WHERE type='EARN'),0) AS points_earned,
      COALESCE((SELECT SUM(-points) FROM loyalty_transactions WHERE type='REDEEM'),0) AS points_redeemed
    `).catch(() => ({ members_with_points: 0, points_outstanding: 0, points_earned: 0, points_redeemed: 0 }));
    return NextResponse.json({ settings, audit, stats });
  } catch (error) { return handleRouteError(error, 'Could not load loyalty rules.'); }
}

export async function PUT(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin'] });
    if (auth.error) return auth.error;
    const input = await request.json();
    const earn = Number(input.earnRateAmount);
    const points = Number(input.pointsPerCurrency);
    const max = Number(input.redeemMaxPercent);
    if (!Number.isFinite(earn) || earn <= 0 || earn > 1000000 ||
      !Number.isFinite(points) || points <= 0 || points > 1000000 ||
      !Number.isFinite(max) || max <= 0 || max > 100)
      return NextResponse.json({ error: 'Enter a positive earn rate, positive redemption conversion and a maximum from 1 to 100%.' }, { status: 400 });
    let tiers;
    try { tiers = normalizeLoyaltyTiers(input.tiers); }
    catch (error) { return NextResponse.json({ error: error.message }, { status: error.status || 400 }); }
    const db = Database.getInstance();
    await ensureLoyaltySettingsAudit(db);
    const before = await getLoyaltySettings(db);
    const next = { earnRateAmount: earn, pointsPerCurrency: points, redeemMaxPercent: max, enabled: input.enabled === true, tiers };
    await db.transaction(async (tx) => {
      for (const [key, value] of Object.entries({
        loyalty_earn_rate_amount: earn, loyalty_points_per_currency: points,
        loyalty_redeem_max_percent: max, loyalty_enabled: next.enabled ? 1 : 0,
        loyalty_tiers: JSON.stringify(tiers),
      })) await tx.run(`INSERT INTO system_settings (setting_key,setting_value) VALUES (?,?)
        ON CONFLICT (setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=CURRENT_TIMESTAMP`, [key, String(value)]);
      await tx.run(`INSERT INTO retail_loyalty_settings_audit (old_value,new_value,actor_id) VALUES (?,?,?)`,
        [JSON.stringify(before), JSON.stringify(next), auth.user.id]);
    });
    return NextResponse.json({ settings: await getLoyaltySettings(db) });
  } catch (error) { return handleRouteError(error, 'Could not save loyalty rules.'); }
}
