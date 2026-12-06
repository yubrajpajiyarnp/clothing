import { staffOrderView } from '@/lib/retail-order-view.js';
import { NextResponse } from 'next/server';
import Database from '@/lib/db/index';
import { requireAuth, handleRouteError } from '@/lib/api-guard.js';
import { getOnlineOrder } from '@/lib/retail-online-orders.js';
import { deliveryFeeFromSettings, ensureOnlineStoreSettings } from '@/lib/retail-storefront.js';

export async function GET(request, context) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'retail_online_orders.view' });
    if (auth.error) return auth.error;
    const { id } = await context.params;
    const db = Database.getInstance();
    const order = await getOnlineOrder(db, id);
    await ensureOnlineStoreSettings(db);
    const settings = await db.get('SELECT delivery_fee,delivery_fee_min,delivery_fee_max,free_delivery_threshold FROM retail_online_settings WHERE id=1');
    const delivery = order.fulfillment_type === 'DELIVERY'
      ? deliveryFeeFromSettings(settings, Number(order.subtotal) - Number(order.discount_amount || 0))
      : null;
    return NextResponse.json({
      retail_online_order: {
        ...staffOrderView(order),
        delivery_fee_min: delivery?.min ?? null,
        delivery_fee_max: delivery?.max ?? null,
        delivery_estimate: delivery?.estimate ?? null,
        delivery_is_range: !!(delivery?.is_range && !(Number(order.delivery_charge) > 0)),
      },
    });
  } catch (error) {
    return handleRouteError(error, 'Could not load online order.');
  }
}
