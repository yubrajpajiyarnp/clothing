import { NextResponse } from 'next/server';
import Database from '@/lib/db/index';
import { requireAuth, handleRouteError } from '@/lib/api-guard.js';
import { redactRetailCost } from '@/lib/retail-cost-visibility.js';

/** Current retail, wholesale and last purchase cost of the variants on a purchase being entered. */
export async function GET(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'retail_purchasing.grn.receive' });
    if (auth.error) return auth.error;
    const ids = [...new Set((new URL(request.url).searchParams.get('ids') || '').split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 200);
    if (!ids.length) return NextResponse.json({ variants: [] });
    const rows = await Database.getInstance().all(
      `SELECT id, price, wholesale_price, purchase_cost FROM product_variants WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    return NextResponse.json({ variants: redactRetailCost(rows, auth.user.role, 'retail_purchasing.view_cost') });
  } catch (error) {
    return handleRouteError(error, 'Could not load prices.');
  }
}
