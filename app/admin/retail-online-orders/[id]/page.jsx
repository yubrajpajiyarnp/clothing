'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter, usePathname } from 'next/navigation';
import { useCapabilities } from '@/lib/use-capabilities';
import { ArrowLeft, Loader2, Package, Banknote, Truck, Store } from 'lucide-react';
import AdminLayout from '@/components/admin/admin-layout';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';
import { useToast } from '@/components/ui/toast';
import { friendlyFromError, friendlyMessage } from '@/lib/friendly-message';

const STATUS_BADGE = {
  PENDING: 'bg-slate-100 text-slate-700',
  CONFIRMED: 'bg-sky-100 text-sky-800',
  PROCESSING: 'bg-amber-100 text-amber-900',
  READY: 'bg-violet-100 text-violet-800',
  SHIPPED: 'bg-cyan-100 text-cyan-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  CANCELLED: 'bg-red-100 text-red-700',
  EXPIRED: 'bg-orange-100 text-orange-800',
};
const PAY_BADGE = {
  UNPAID: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  PENDING: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  PAID: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200',
  REFUNDED: 'bg-slate-50 text-slate-600 ring-1 ring-slate-200',
  PARTIALLY_REFUNDED: 'bg-slate-50 text-slate-600 ring-1 ring-slate-200',
};
const NEXT_STATUS = { CONFIRMED: 'PROCESSING', PROCESSING: 'READY', READY: 'SHIPPED' };

export default function RetailOnlineOrderDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const prefix = usePathname().startsWith('/cashier') ? '/cashier' : '/admin';
  const { can } = useCapabilities();
  const { addToast } = useToast();
  const [order, setOrder] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [serials, setSerials] = useState({});
  const [deliveryFee, setDeliveryFee] = useState('');

  const load = useCallback(() => {
    apiJson(`/api/admin/retail-online-orders/${id}`)
      .then((d) => {
        const o = d.retail_online_order;
        setOrder(o);
        if (o?.fulfillment_type === 'DELIVERY') {
          const seeded = Number(o.delivery_charge) > 0 ? o.delivery_charge : (o.delivery_fee_min ?? '');
          setDeliveryFee(String(seeded === '' || seeded == null ? '' : seeded));
        }
      })
      .catch(() => setOrder(null));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const act = async (action, body) => {
    setBusy(true);
    try {
      const d = await apiJson(`/api/admin/retail-online-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify(body || {}) });
      addToast(friendlyMessage('save_success', { description: d.message }));
      load();
    } catch (e) {
      addToast(friendlyFromError(e, 'save_failed'));
    } finally {
      setBusy(false);
    }
  };

  if (order === undefined) {
    return (
      <AdminLayout>
        <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>
      </AdminLayout>
    );
  }
  if (!order) {
    return (
      <AdminLayout>
        <div className="p-6 text-center text-gray-500">Order not found.</div>
      </AdminLayout>
    );
  }

  const nextStatus = order.status === 'READY' && order.fulfillment_type === 'PICKUP' ? null : NEXT_STATUS[order.status];
  const needsDeliveryFee = order.fulfillment_type === 'DELIVERY' && !order.retail_sale_id;
  const fulfillBody = {
    payment_method: method,
    payment_reference: reference,
    payment_verified: verified,
    serials,
    ...(needsDeliveryFee ? { delivery_charge: deliveryFee === '' ? undefined : Number(deliveryFee) } : {}),
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
        <button type="button" onClick={() => router.back()} className="inline-flex items-center gap-1.5 text-sm text-gray-500 transition hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        <header className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="bg-gradient-to-br from-slate-50 via-white to-emerald-50/40 px-5 py-6 sm:px-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700">Online order</p>
                <h1 className="mt-1 font-serif text-3xl tracking-wide text-gray-900 sm:text-4xl">{order.order_number}</h1>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
                  <span className="font-medium text-gray-800">{order.source}</span>
                  <span aria-hidden>·</span>
                  <span className="inline-flex items-center gap-1">
                    {order.fulfillment_type === 'PICKUP' ? <Store className="h-3.5 w-3.5" /> : <Truck className="h-3.5 w-3.5" />}
                    {order.fulfillment_type === 'PICKUP' ? 'Pickup' : 'Delivery'}
                  </span>
                  {(order.customer_name || order.customer_phone) && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{[order.customer_name, order.customer_phone].filter(Boolean).join(' · ')}</span>
                    </>
                  )}
                </p>
                {order.shipping_address && <p className="mt-2 max-w-xl text-sm text-gray-500">{order.shipping_address}</p>}
                {order.delivery_notes && <p className="mt-1 text-sm text-gray-500">Note: {order.delivery_notes}</p>}
              </div>
              <div className="flex flex-col items-end gap-2">
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_BADGE[order.status] || STATUS_BADGE.PENDING}`}>{order.status}</span>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${PAY_BADGE[order.payment_status] || PAY_BADGE.UNPAID}`}>{order.payment_status}</span>
              </div>
            </div>
            {order.retail_sale_id && (
              <button type="button" onClick={() => router.push(`${prefix}/retail-sales-history/${order.retail_sale_id}`)} className="mt-4 text-sm font-medium text-sky-700 hover:underline">
                View linked sale {order.retail_sale_number} →
              </button>
            )}
          </div>
        </header>

        <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center gap-2 border-b border-gray-100 px-5 py-3">
            <Package className="h-4 w-4 text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-800">Items</h2>
          </div>
          <ul className="divide-y divide-gray-100">
            {order.lines.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-4 px-5 py-3.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900">{l.product_name_snapshot}</p>
                  <p className="text-gray-500">{l.variant_name_snapshot || 'Standard'} · Qty {l.quantity}</p>
                </div>
                <p className="shrink-0 font-medium tabular-nums text-gray-900">{formatCurrency(l.unit_price * l.quantity)}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-1.5 border-t border-gray-100 bg-slate-50/60 px-5 py-4 text-sm">
            <div className="flex justify-between text-gray-600"><span>Subtotal</span><span className="tabular-nums">{formatCurrency(order.subtotal)}</span></div>
            {Number(order.discount_amount) > 0 && <div className="flex justify-between text-gray-600"><span>Discount</span><span className="tabular-nums">−{formatCurrency(order.discount_amount)}</span></div>}
            {order.fulfillment_type === 'DELIVERY' && (
              <div className="flex justify-between text-gray-600">
                <span>Delivery</span>
                <span className="tabular-nums text-right">
                  {Number(order.delivery_charge) > 0
                    ? formatCurrency(order.delivery_charge)
                    : order.delivery_is_range
                      ? <span>{order.delivery_estimate}<span className="block text-xs text-amber-700">Set final fee before fulfill</span></span>
                      : formatCurrency(0)}
                </span>
              </div>
            )}
            <div className="flex justify-between border-t border-gray-200 pt-2 text-base font-semibold text-gray-900">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(order.total)}</span>
            </div>
          </div>
        </section>

        {order.reservations?.length > 0 && (
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold text-gray-800">Stock reservations</h2>
            <ul className="space-y-2">
              {order.reservations.map((r) => (
                <li key={r.id} className="flex items-center justify-between text-sm text-gray-600">
                  <span>Variant #{r.variant_id} × {r.quantity}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${r.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>{String(r.status).toLowerCase()}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!order.retail_sale_id && ['CONFIRMED', 'PROCESSING', 'READY', 'SHIPPED'].includes(order.status) && (
          <section className="rounded-2xl border border-emerald-200 bg-gradient-to-b from-emerald-50/80 to-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex items-start gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700"><Banknote className="h-4 w-4" /></div>
              <div>
                <h2 className="font-semibold text-gray-900">Collect payment & fulfill</h2>
                <p className="mt-0.5 text-sm text-gray-500">Fulfillment posts one canonical sale. After that, use the linked sale for returns.</p>
              </div>
            </div>
            <div className="space-y-4">
              {needsDeliveryFee && (
                <label className="block text-sm font-medium text-gray-700">
                  Delivery fee (Rs)
                  {order.delivery_estimate && <span className="ml-2 font-normal text-gray-500">Suggested {order.delivery_estimate}</span>}
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm"
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(e.target.value)}
                    placeholder={order.delivery_fee_min != null ? String(order.delivery_fee_min) : '0'}
                  />
                </label>
              )}
              <label className="block text-sm font-medium text-gray-700">
                Payment method
                <select className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="cash">Cash collected</option>
                  <option value="online" disabled={!can('retail_online_orders.verify_payment')}>Verified bank / QR payment</option>
                </select>
              </label>
              {method === 'online' && (
                <label className="block text-sm font-medium text-gray-700">
                  Bank verification reference
                  <input className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm" value={reference} onChange={(e) => setReference(e.target.value)} />
                </label>
              )}
              <label className="flex items-start gap-2.5 text-sm text-gray-700">
                <input type="checkbox" className="mt-1" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
                <span>I verified that payment has been received</span>
              </label>
              {order.lines.filter((l) => l.tracking_mode === 'serial').map((l) => (
                <label key={l.id} className="block text-sm font-medium text-gray-700">
                  Serial numbers for {l.product_name_snapshot} (one per line)
                  <textarea className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm" rows={3} onChange={(e) => setSerials({ ...serials, [l.variant_id]: e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) })} />
                </label>
              ))}
            </div>
          </section>
        )}

        {order.events?.length > 0 && (
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold text-gray-800">Order timeline</h2>
            <ol className="space-y-3 border-l-2 border-gray-100 pl-4">
              {order.events.map((e) => (
                <li key={e.id} className="relative text-sm">
                  <span className="absolute -left-[1.35rem] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-white" />
                  <p className="font-medium text-gray-800">{String(e.event).replaceAll('_', ' ')}</p>
                  {e.detail && <p className="text-gray-500">{e.detail}</p>}
                  <p className="text-xs text-gray-400">{new Date(e.created_at).toLocaleString()}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-2">
          {order.status === 'PENDING' && (
            <>
              <Button disabled={busy} onClick={() => act('confirm')}>Confirm (reserve stock)</Button>
              <Button variant="outline" disabled={busy} onClick={() => act('cancel')}>Cancel</Button>
            </>
          )}
          {['CONFIRMED', 'PROCESSING', 'READY', 'SHIPPED'].includes(order.status) && !order.retail_sale_id && (
            <Button
              disabled={busy || !verified || !can('retail_online_orders.fulfill') || (needsDeliveryFee && deliveryFee === '')}
              onClick={() => act('fulfill', fulfillBody)}
            >
              Fulfill → Create Sale
            </Button>
          )}
          {nextStatus && (
            <Button variant="outline" disabled={busy} onClick={() => act('status', { status: nextStatus })}>Mark {nextStatus}</Button>
          )}
          {!order.retail_sale_id && !['CANCELLED', 'DELIVERED', 'PENDING'].includes(order.status) && (
            <Button variant="outline" disabled={busy} onClick={() => act('cancel')}>Cancel</Button>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
