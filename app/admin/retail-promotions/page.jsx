'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import AdminLayout from '@/components/admin/admin-layout';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';
import { useToast } from '@/components/ui/toast';
import { friendlyFromError, friendlyMessage } from '@/lib/friendly-message';

const OFFER_TYPES = [
  { value: 'discount', label: 'Discount', hint: '% or Rs off' },
  { value: 'buy_x_get_y', label: 'Buy X Get Y', hint: 'e.g. buy 2 get 1 free' },
  { value: 'quantity_price', label: 'N for Rs X', hint: 'e.g. 3 for Rs 500' },
  { value: 'quantity_discount', label: 'Bulk discount', hint: '% off when buying N+' },
  { value: 'bundle', label: 'Bundle', hint: 'Fixed combo price' },
];
const SCOPES = [
  { value: 'order', label: 'Whole bill' },
  { value: 'category', label: 'Categories' },
  { value: 'item', label: 'Products' },
  { value: 'variant', label: 'Variants (size/colour)' },
  { value: 'brand', label: 'Brands' },
];
const NEEDS_TARGET = ['buy_x_get_y', 'quantity_discount'];

/** Click-to-toggle list with search. options: [{ value, label, sub? }] */
function Picker({ options, selected, onChange, allowCustom = false }) {
  const [q, setQ] = useState('');
  const picked = new Set(selected);
  const needle = q.trim().toLowerCase();
  // ponytail: renders first 300 matches; search narrows big catalogs
  const shown = options.filter((o) => !needle || `${o.label} ${o.sub || ''}`.toLowerCase().includes(needle)).slice(0, 300);
  const toggle = (v) => onChange(picked.has(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  const labelOf = (v) => options.find((o) => o.value === v)?.label ?? v;
  const canAdd = allowCustom && q.trim() && !options.some((o) => String(o.value).toLowerCase() === needle) && !picked.has(q.trim());

  return (
    <div className="rounded-xl border border-gray-200">
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-gray-200 p-3">
          {selected.map((v) => (
            <button key={v} type="button" onClick={() => toggle(v)} className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700">
              {labelOf(v)} <X className="w-3 h-3" />
            </button>
          ))}
          <button type="button" onClick={() => onChange([])} className="ml-auto text-xs text-gray-500 hover:text-red-600">Clear all</button>
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-gray-200 px-3">
        <Search className="w-4 h-4 text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="flex-1 py-2.5 text-sm outline-none" />
        {canAdd && (
          <button type="button" onClick={() => { onChange([...selected, q.trim()]); setQ(''); }} className="text-xs font-medium text-emerald-700">+ Add “{q.trim()}”</button>
        )}
      </div>
      <div className="grid max-h-72 gap-1.5 overflow-y-auto p-2 sm:grid-cols-2 lg:grid-cols-3">
        {shown.length === 0 && <div className="col-span-full py-6 text-center text-sm text-gray-400">Nothing found.</div>}
        {shown.map((o) => {
          const on = picked.has(o.value);
          return (
            <button key={o.value} type="button" onClick={() => toggle(o.value)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${on ? 'border-emerald-600 bg-emerald-50' : 'border-gray-200 hover:bg-gray-50'}`}>
              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-300'}`}>{on && <Check className="w-3 h-3" />}</span>
              <span className="min-w-0">
                <span className="block truncate text-gray-900">{o.label}</span>
                {o.sub && <span className="block truncate text-xs text-gray-400">{o.sub}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function RetailPromotionsPage() {
  const { addToast } = useToast();
  const [rows, setRows] = useState(undefined);
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiJson('/api/admin/retail-promotions').then((d) => { setRows(d.promotions || []); setCategories(d.categories || []); }).catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    apiJson('/api/admin/products?channel=pos').then((d) => setProducts(d.products || [])).catch(() => {});
  }, []);

  const [form, setForm] = useState({
    name: '', code: '', offer_type: 'discount', discount_type: 'percent', discount_value: '', scope: 'order',
    buy_quantity: 1, reward_quantity: 1, quantity_price_amount: '', minimum_order_amount: 0, target_ids: [], target_values: [],
    bundle_component_ids: [], stackable: false, priority: 0, auto_apply: true, starts_at: '', ends_at: '',
  });

  const categoryOptions = useMemo(() => categories.map((c) => ({ value: c.id, label: c.name })), [categories]);
  const productOptions = useMemo(() => products.map((p) => ({ value: p.id, label: p.name, sub: p.category_name })), [products]);
  const variantOptions = useMemo(() => products.flatMap((p) => (p.variants || []).map((v) => ({ value: v.id, label: `${p.name} · ${v.variant_name}`, sub: v.sku || v.barcode }))), [products]);
  const brandOptions = useMemo(() => [...new Set(products.map((p) => String(p.brand || '').trim()).filter(Boolean))].sort().map((b) => ({ value: b, label: b })), [products]);

  // Changing scope changes what target ids mean, so the old picks must go.
  const setScope = (scope) => setForm((f) => ({ ...f, scope, target_ids: [], target_values: [] }));
  const setOfferType = (offer_type) => setForm((f) => ({
    ...f, offer_type, ...(NEEDS_TARGET.includes(offer_type) && f.scope === 'order' ? { scope: 'item', target_ids: [], target_values: [] } : {}),
  }));

  const submit = async () => {
    setBusy(true);
    try {
      await apiJson('/api/admin/retail-promotions', { method: 'POST', body: JSON.stringify(form) });
      addToast(friendlyMessage('save_success', { description: 'Promotion created.' }));
      setShowNew(false);
      setForm({ name: '', code: '', offer_type: 'discount', discount_type: 'percent', discount_value: '', scope: 'order', buy_quantity: 1, reward_quantity: 1, quantity_price_amount: '', minimum_order_amount: 0, target_ids: [], target_values: [], bundle_component_ids: [], stackable: false, priority: 0, auto_apply: true, starts_at: '', ends_at: '' });
      load();
    } catch (e) { addToast(friendlyFromError(e, 'save_failed')); }
    finally { setBusy(false); }
  };

  const toggleActive = async (row) => {
    try {
      await apiJson(`/api/admin/retail-promotions/${row.id}`, { method: 'PATCH', body: JSON.stringify({ is_active: !row.is_active }) });
      load();
    } catch (e) { addToast(friendlyFromError(e, 'save_failed')); }
  };

  const remove = async (row) => {
    try {
      await apiJson(`/api/admin/retail-promotions/${row.id}`, { method: 'DELETE' });
      load();
    } catch (e) { addToast(friendlyFromError(e, 'save_failed')); }
  };

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Retail Promotions</h1>
          <Button onClick={() => setShowNew(true)}><Plus className="w-4 h-4 mr-1" /> New Promotion</Button>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
          {rows === undefined ? (
            <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
          ) : rows.length === 0 ? (
            <div className="text-center text-sm text-gray-400 py-10">No promotions yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="text-left px-4 py-2">Name</th>
                  <th className="text-left px-4 py-2">Type</th>
                  <th className="text-left px-4 py-2">Scope</th>
                  <th className="text-left px-4 py-2">Code</th>
                  <th className="text-right px-4 py-2">Uses</th>
                  <th className="text-right px-4 py-2">Saved</th>
                  <th className="text-left px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100">
                    <td className="px-4 py-2 font-medium text-gray-900">{r.name}</td>
                    <td className="px-4 py-2 text-gray-600">{r.offer_type.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2 text-gray-600">{r.scope}{r.stackable ? ' · stackable' : ''}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.code || '—'}</td>
                    <td className="px-4 py-2 text-right">{r.uses}</td>
                    <td className="px-4 py-2 text-right">{formatCurrency(r.saved)}</td>
                    <td className="px-4 py-2">
                      <button onClick={() => toggleActive(r)} className={`px-2 py-0.5 rounded-full text-xs font-medium ${r.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-500'}`}>
                        {r.is_active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button onClick={() => remove(r)} className="text-gray-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {showNew && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-2 sm:p-4">
          <div className="flex w-full max-w-4xl flex-col rounded-2xl bg-white h-[94dvh]">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h3 className="text-xl font-bold text-gray-900">New Offer</h3>
              <button type="button" onClick={() => setShowNew(false)} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700" aria-label="Close"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 text-base">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm"><span className="font-medium text-gray-700">Offer name</span>
                <input value={form.name} placeholder="e.g. Tihar 10% off" onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
              </label>
              <label className="block text-sm"><span className="font-medium text-gray-700">Coupon code <span className="font-normal text-gray-400">(blank = applies automatically)</span></span>
                <input value={form.code} placeholder="Optional" onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5 font-mono" />
              </label>
            </div>

            <div>
              <div className="mb-2 text-sm font-medium text-gray-700">Offer type</div>
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {OFFER_TYPES.map((t) => (
                  <button key={t.value} type="button" onClick={() => setOfferType(t.value)}
                    className={`rounded-xl border-2 px-3 py-3 text-left transition ${form.offer_type === t.value ? 'border-emerald-600 bg-emerald-50' : 'border-gray-200 hover:border-gray-300'}`}>
                    <div className="text-sm font-semibold text-gray-900">{t.label}</div>
                    <div className="mt-0.5 text-xs text-gray-500">{t.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            {form.offer_type === 'discount' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm"><span className="font-medium text-gray-700">Discount type</span>
                  <select value={form.discount_type} onChange={(e) => setForm((f) => ({ ...f, discount_type: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5">
                    <option value="percent">Percent</option>
                    <option value="fixed">Fixed Rs</option>
                  </select>
                </label>
                <label className="block text-sm"><span className="font-medium text-gray-700">Value</span>
                  <input type="number" value={form.discount_value} onChange={(e) => setForm((f) => ({ ...f, discount_value: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
              </div>
            )}
            {form.offer_type === 'quantity_discount' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm"><span className="font-medium text-gray-700">Min quantity</span>
                  <input type="number" value={form.buy_quantity} onChange={(e) => setForm((f) => ({ ...f, buy_quantity: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
                <label className="block text-sm"><span className="font-medium text-gray-700">Percent off</span>
                  <input type="number" value={form.discount_value} onChange={(e) => setForm((f) => ({ ...f, discount_value: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
              </div>
            )}
            {form.offer_type === 'quantity_price' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm"><span className="font-medium text-gray-700">Group size (N)</span>
                  <input type="number" value={form.buy_quantity} onChange={(e) => setForm((f) => ({ ...f, buy_quantity: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
                <label className="block text-sm"><span className="font-medium text-gray-700">Price for N</span>
                  <input type="number" value={form.quantity_price_amount} onChange={(e) => setForm((f) => ({ ...f, quantity_price_amount: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
              </div>
            )}
            {form.offer_type === 'buy_x_get_y' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm"><span className="font-medium text-gray-700">Buy quantity</span>
                  <input type="number" value={form.buy_quantity} onChange={(e) => setForm((f) => ({ ...f, buy_quantity: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
                <label className="block text-sm"><span className="font-medium text-gray-700">Free quantity</span>
                  <input type="number" value={form.reward_quantity} onChange={(e) => setForm((f) => ({ ...f, reward_quantity: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
              </div>
            )}
            {form.offer_type === 'bundle' && (
              <>
                <label className="block text-sm"><span className="font-medium text-gray-700">Bundle price</span>
                  <input type="number" value={form.quantity_price_amount} onChange={(e) => setForm((f) => ({ ...f, quantity_price_amount: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
                </label>
                <div className="text-sm"><span className="font-medium text-gray-700">Products in the bundle <span className="font-normal text-gray-400">(tap 2 or more)</span></span>
                  <Picker options={productOptions} selected={form.bundle_component_ids}
                    onChange={(ids) => setForm((f) => ({ ...f, bundle_component_ids: ids }))} />
                </div>
              </>
            )}

            <div>
              <div className="mb-2 text-sm font-medium text-gray-700">Applies to</div>
              <div className="flex flex-wrap gap-2">
                {SCOPES.map((s) => {
                  const off = s.value === 'order' && NEEDS_TARGET.includes(form.offer_type);
                  return (
                    <button key={s.value} type="button" disabled={off} onClick={() => setScope(s.value)}
                      className={`rounded-full border-2 px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${form.scope === s.value ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-200 text-gray-700 hover:border-gray-300'}`}>
                      {s.label}
                    </button>
                  );
                })}
              </div>
              {form.scope !== 'order' && (
                <div className="mt-3">
                  <Picker
                    key={form.scope}
                    options={form.scope === 'category' ? categoryOptions : form.scope === 'item' ? productOptions : form.scope === 'variant' ? variantOptions : brandOptions}
                    selected={form.scope === 'brand' ? form.target_values : form.target_ids}
                    allowCustom={form.scope === 'brand'}
                    onChange={(vals) => setForm((f) => (f.scope === 'brand' ? { ...f, target_values: vals } : { ...f, target_ids: vals }))}
                  />
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm"><span className="font-medium text-gray-700">Starts</span>
                <input type="datetime-local" value={form.starts_at} onChange={(e) => setForm((f) => ({ ...f, starts_at: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
              </label>
              <label className="block text-sm"><span className="font-medium text-gray-700">Ends</span>
                <input type="datetime-local" value={form.ends_at} onChange={(e) => setForm((f) => ({ ...f, ends_at: e.target.value }))} className="w-full mt-1 border border-gray-300 rounded-lg px-3 py-2.5" />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={form.stackable} onChange={(e) => setForm((f) => ({ ...f, stackable: e.target.checked }))} /> Can combine with other offers</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={form.auto_apply && !form.code} onChange={(e) => setForm((f) => ({ ...f, auto_apply: e.target.checked }))} disabled={!!form.code} /> Apply automatically</label>
              <label className="flex items-center gap-2">Priority
                <input type="number" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))} className="w-20 border border-gray-300 rounded-lg px-2 py-1.5" />
              </label>
            </div>
            </div>

            <div className="flex gap-3 border-t border-gray-200 px-6 py-4">
              <button type="button" onClick={() => setShowNew(false)} className="rounded-lg bg-gray-100 px-6 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-200">Cancel</button>
              <Button className="flex-1" disabled={busy} onClick={submit}>{busy ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null} Create offer</Button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
