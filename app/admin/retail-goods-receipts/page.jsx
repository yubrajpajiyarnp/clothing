'use client';

/** Record a supplier delivery and its resulting purchase, stock and payable. */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { ScanLine, Trash2, Loader2, CheckCircle2, Package, PackagePlus, ShoppingCart, Truck, Plus, X } from 'lucide-react';
import AdminLayout from '@/components/admin/admin-layout';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';
import ProductVariantPicker from '@/components/commerce/product-variant-picker';
import { useCapabilities } from '@/lib/use-capabilities';
import { useScan } from '@/components/erp/keyboard';

const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20';
const cell = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-right text-sm tabular-nums focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-50 disabled:text-slate-500';
const paymentLabels = { credit: 'On credit', cash: 'Cash', online: 'Online / bank', business_funding: 'Business funding', owner_pocket: 'Owner pocket' };
const receivedOf = (line) => (line.tracking_mode === 'batch' ? line.batches.reduce((sum, batch) => sum + Number(batch.quantity || 0), 0) : Number(line.quantity));
const priceChanged = (line) => line.priced && (String(line.price ?? '') !== String(line.orig_price ?? '') || String(line.wholesale_price ?? '') !== String(line.orig_wholesale ?? ''));

export default function RetailGoodsReceiptsPage() {
  const { addToast } = useToast();
  const { can } = useCapabilities();
  const notify = useCallback((description, variant = 'default') => addToast({ description, variant, duration: variant === 'error' ? 5000 : 3000 }), [addToast]);
  const canCost = can('retail_purchasing.view_cost');
  const canPrice = can('catalog.manage');

  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState('');
  const [newSupplier, setNewSupplier] = useState(null);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [purchaseOrderId, setPurchaseOrderId] = useState('');
  const [scanCode, setScanCode] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('credit');
  const [receipts, setReceipts] = useState([]);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(null); // { barcode } while the new-product panel is open
  const [historySearch, setHistorySearch] = useState('');
  const [historySupplier, setHistorySupplier] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');

  // { local_id, variant_id, name, variant_name, tracking_mode, purchase_order_line_id, quantity, unit_cost,
  //   price, wholesale_price, orig_price, orig_wholesale, priced, batches: [{batch_number, expiry_date, quantity}], serial_numbers }
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(null);

  const loadReceipts = useCallback(() => {
    const params = new URLSearchParams({ page: String(historyPage) });
    if (historySearch.trim()) params.set('q', historySearch.trim());
    if (historySupplier) params.set('supplier_id', historySupplier);
    if (historyStatus) params.set('status', historyStatus);
    if (historyFrom) params.set('from', historyFrom);
    if (historyTo) params.set('to', historyTo);
    setHistoryLoading(true);
    setHistoryError('');
    apiJson(`/api/admin/retail-goods-receipts?${params}`)
      .then((d) => { setReceipts(d.goods_receipts || []); setHistoryTotal(d.pagination?.total || 0); })
      .catch((error) => { setHistoryError(error?.error || error?.message || 'Could not load purchase history.'); setReceipts([]); })
      .finally(() => setHistoryLoading(false));
  }, [historyPage, historySearch, historySupplier, historyStatus, historyFrom, historyTo]);

  useEffect(() => {
    apiJson('/api/admin/suppliers?page_size=200').then((d) => setSuppliers(d.suppliers || [])).catch(() => {});
    loadReceipts();
  }, [loadReceipts]);

  useEffect(() => {
    if (!supplierId) { setPurchaseOrders([]); return; }
    apiJson(`/api/admin/retail-purchase-orders?supplier_id=${supplierId}&page_size=100`)
      .then((d) => setPurchaseOrders((d.purchase_orders || []).filter((po) => ['APPROVED','PARTIALLY_RECEIVED'].includes(po.status))))
      .catch(() => setPurchaseOrders([]));
  }, [supplierId]);

  const [poDetail, setPoDetail] = useState(null);
  useEffect(() => {
    const poId = new URLSearchParams(window.location.search).get('po');
    if (!poId) return;
    setOpen(true);
    apiJson(`/api/admin/retail-purchase-orders/${poId}`).then((result) => {
      setSupplierId(String(result.purchase_order.supplier_id));
      setPurchaseOrderId(String(result.purchase_order.id));
    }).catch(() => notify('Could not load the selected purchase order.', 'error'));
  }, [notify]);
  useEffect(() => {
    if (!purchaseOrderId) { setPoDetail(null); return; }
    let active = true;
    apiJson(`/api/admin/retail-purchase-orders/${purchaseOrderId}`).then((d) => {
      if (!active) return;
      const order = d.purchase_order;
      setPoDetail(order);
      setLines(order.lines.filter((line) => Number(line.ordered_quantity) > Number(line.quantity_received)).map((line) => {
        const remaining = Number(line.ordered_quantity) - Number(line.quantity_received);
        return { local_id: `po-${line.id}`, variant_id: line.variant_id, name: line.product_name, variant_name: line.variant_name,
          tracking_mode: line.tracking_mode || 'none', purchase_order_line_id: line.id, quantity: remaining,
          unit_cost: Number(line.unit_cost), batches: line.tracking_mode === 'batch' ? [{ batch_number: '', expiry_date: '', quantity: remaining }] : [], serial_numbers: [] };
      }));
    }).catch(() => { if (active) setPoDetail(null); });
    return () => { active = false; };
  }, [purchaseOrderId]);

  // Fill each new line with the item's current retail and wholesale price, and its last purchase cost.
  const requestedPrices = useRef(new Set());
  useEffect(() => {
    const ids = [...new Set(lines.filter((l) => !l.priced && !requestedPrices.current.has(l.variant_id)).map((l) => l.variant_id))];
    if (!ids.length) return;
    ids.forEach((id) => requestedPrices.current.add(id));
    apiJson(`/api/admin/retail-goods-receipts/prices?ids=${ids.join(',')}`).then(({ variants }) => {
      const byId = new Map(variants.map((v) => [Number(v.id), v]));
      setLines((prev) => prev.map((l) => {
        const v = byId.get(Number(l.variant_id));
        if (l.priced) return l;
        if (!v) return { ...l, priced: true };
        const keepCost = l.purchase_order_line_id || Number(l.unit_cost) > 0 || v.purchase_cost == null;
        return { ...l, priced: true, price: v.price ?? '', wholesale_price: v.wholesale_price ?? '', orig_price: v.price ?? '', orig_wholesale: v.wholesale_price ?? '', unit_cost: keepCost ? l.unit_cost : Number(v.purchase_cost) };
      }));
    }).catch(() => notify('Could not load current prices. You can still type them.', 'warning'))
      .finally(() => ids.forEach((id) => requestedPrices.current.delete(id)));
  }, [lines, notify]);

  const asMatch = (row) => ({ variantId: row.id, name: row.title, variantName: row.variant_name, trackingMode: row.tracking_mode || 'none' });

  const addLine = useCallback((match, matchedPoLine) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.variant_id === match.variantId);
      if (existing?.purchase_order_line_id) return prev;
      if (existing && existing.tracking_mode !== 'batch') {
        return prev.map((l) => l.local_id === existing.local_id ? { ...l, quantity: Number(l.quantity) + 1 } : l);
      }
      if (existing) return prev; // batch-tracked: let the cashier add batch rows manually below instead of guessing a repeat
      const remaining = matchedPoLine ? Math.max(0, Number(matchedPoLine.ordered_quantity) - Number(matchedPoLine.quantity_received)) : 1;
      return [...prev, {
        local_id: `${Date.now()}-${Math.random()}`, variant_id: match.variantId, name: match.name, variant_name: match.variantName,
        tracking_mode: match.trackingMode, purchase_order_line_id: matchedPoLine?.id || null,
        quantity: matchedPoLine ? remaining : 1, unit_cost: matchedPoLine ? Number(matchedPoLine.unit_cost) : 0,
        batches: match.trackingMode === 'batch' ? [{ batch_number: '', expiry_date: '', quantity: matchedPoLine ? remaining : 1 }] : [],
        serial_numbers: [],
      }];
    });
  }, []);

  // A purchase against an order can only receive that order's lines; the server refuses anything else.
  const pick = useCallback((match) => {
    const matchedPoLine = poDetail?.lines?.find((l) => l.variant_id === match.variantId);
    if (poDetail && !matchedPoLine) return notify(`"${match.name}" is not on ${poDetail.po_number}. Record it as a separate purchase without an order.`, 'error');
    addLine(match, matchedPoLine);
  }, [poDetail, addLine, notify]);

  const handleScan = useCallback(async (code) => {
    let match;
    try {
      const result = await apiJson(`/api/admin/commerce/search?group=products&limit=8&q=${encodeURIComponent(code)}`);
      const row = (result.groups[0]?.results || []).find((candidate) => String(candidate.barcode) === code || String(candidate.sku) === code);
      if (row) match = asMatch(row);
    } catch { /* Keep the scan field available for retry. */ }
    if (match) return pick(match);
    if (canPrice && !poDetail) { setCreating({ barcode: code }); return notify(`${code} is new. Add it as a product below.`); }
    notify(`No product has barcode or SKU ${code}.`, 'error');
  }, [pick, canPrice, poDetail, notify]);
  // A scan with the scan box unfocused still adds the line; on the purchases list it goes to Billing as usual.
  useScan((code) => (open && !creating ? handleScan(code) : false));

  const updateLine = (localId, patch) => setLines((prev) => prev.map((l) => l.local_id === localId ? { ...l, ...patch } : l));
  const updateBatch = (localId, idx, patch) => setLines((prev) => prev.map((l) => l.local_id === localId ? { ...l, batches: l.batches.map((b, i) => i === idx ? { ...b, ...patch } : b) } : l));
  const addBatchRow = (localId) => setLines((prev) => prev.map((l) => l.local_id === localId ? { ...l, batches: [...l.batches, { batch_number: '', expiry_date: '', quantity: 0 }] } : l));
  const removeLine = (localId) => setLines((prev) => prev.filter((l) => l.local_id !== localId));

  const addSerial = (line, raw) => {
    const serial = String(raw || '').trim();
    if (!serial) return;
    if (line.serial_numbers.includes(serial)) return notify(`Serial ${serial} is already captured.`, 'warning');
    updateLine(line.local_id, { serial_numbers: [...line.serial_numbers, serial], serial_entry: '' });
  };

  const changeSupplier = (value) => {
    setSupplierId(value);
    if (purchaseOrderId) { setPurchaseOrderId(''); setLines([]); }
  };

  const saveSupplier = async () => {
    if (!newSupplier?.name.trim()) return;
    try {
      const { supplier } = await apiJson('/api/admin/suppliers', { method: 'POST', body: JSON.stringify({ name: newSupplier.name.trim(), phone: newSupplier.phone.trim() || null }) });
      setSuppliers((prev) => [...prev.filter((s) => s.id !== supplier.id), supplier].sort((a, b) => a.name.localeCompare(b.name)));
      changeSupplier(String(supplier.id));
      setNewSupplier(null);
    } catch (e) { notify(e.error || 'Could not add the supplier.', 'error'); }
  };

  const clearDraft = () => {
    setLines([]); setPurchaseOrderId(''); setPoDetail(null); setInvoiceNumber(''); setInvoiceDate(''); setCreating(null);
  };

  const units = lines.reduce((sum, line) => sum + (receivedOf(line) || 0), 0);
  const total = lines.reduce((sum, line) => sum + Number(line.unit_cost || 0) * (receivedOf(line) || 0), 0);
  const priceUpdates = canPrice ? lines.filter(priceChanged).map((l) => ({ variantId: l.variant_id, price: l.price, wholesalePrice: l.wholesale_price })) : [];

  const submit = async () => {
    if (!supplierId) return notify('Choose a supplier.', 'warning');
    if (!lines.length) return notify('Add at least one product.', 'warning');
    for (const line of lines) {
      const received = receivedOf(line);
      if (!Number.isFinite(received) || received <= 0) return notify(`Enter a quantity greater than zero for ${line.name}.`, 'warning');
      if (line.tracking_mode === 'serial' && line.serial_numbers.length !== Number(line.quantity)) return notify(`Capture ${line.quantity} serials for ${line.name}.`, 'warning');
      if (line.tracking_mode === 'batch' && (line.batches.some((batch) => Number(batch.quantity) > 0 && !batch.batch_number.trim()) || !line.batches.some((batch) => Number(batch.quantity) > 0))) return notify(`Complete batch number and quantity for ${line.name}.`, 'warning');
      if (priceChanged(line) && String(line.price ?? '').trim() === '') return notify(`Enter a retail price for ${line.name}.`, 'warning');
    }
    setBusy(true);
    try {
      const payload = {
        supplierId: Number(supplierId),
        purchaseOrderId: purchaseOrderId ? Number(purchaseOrderId) : null,
        invoiceNumber: invoiceNumber.trim() || null,
        invoiceDate: invoiceDate || null,
        paymentMethod,
        lines: lines.map((l) => ({
          purchaseOrderLineId: l.purchase_order_line_id,
          variantId: l.variant_id,
          quantityReceived: receivedOf(l),
          unitCost: Number(l.unit_cost),
          batches: l.tracking_mode === 'batch' ? l.batches.filter((b) => Number(b.quantity) > 0).map((b) => ({ batchNumber: b.batch_number, expiryDate: b.expiry_date || null, quantity: Number(b.quantity) })) : undefined,
          serialNumbers: l.tracking_mode === 'serial' ? l.serial_numbers : undefined,
        })),
      };
      const created = await apiJson('/api/admin/retail-goods-receipts', { method: 'POST', body: JSON.stringify(payload) });
      const grnId = created.goods_receipt.id;
      const result = await apiJson(`/api/admin/retail-goods-receipts/${grnId}/post`, { method: 'POST', body: JSON.stringify({ price_updates: priceUpdates }) });
      setPosted({ ...result.goods_receipt, prices_changed: priceUpdates.length });
      clearDraft();
      loadReceipts();
      setOpen(false);
      notify(`${result.goods_receipt.grn_number} saved.`, 'success');
    } catch (e) {
      notify(e.error || 'Failed to save the purchase.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const supplierName = suppliers.find((s) => String(s.id) === String(supplierId))?.name;
  const columns = canCost ? 'lg:grid-cols-[minmax(0,1fr)_5.5rem_7rem_7rem_7rem_7rem_2.25rem]' : 'lg:grid-cols-[minmax(0,1fr)_5.5rem_7rem_7rem_2.25rem]';

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Inventory / Purchases</p><h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950">Purchases</h1><p className="mt-1 text-sm text-slate-600">Record a supplier delivery. The purchase, stock and payment record are saved together.</p></div>
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/retail-purchase-orders" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">View purchase orders</Link>
            <Button onClick={() => { setPosted(null); setOpen(true); }}><Plus className="mr-2 h-4 w-4" /> {lines.length ? `Continue purchase (${lines.length})` : 'New purchase'}</Button>
          </div>
        </header>

        {posted && <div role="status" className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800"><CheckCircle2 className="h-5 w-5" /> {posted.grn_number} saved. Stock and accounts updated{posted.prices_changed ? `, ${posted.prices_changed} selling price${posted.prices_changed === 1 ? '' : 's'} changed` : ''}.</div>}

        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Purchase history">
          <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-2"><ShoppingCart className="h-5 w-5 text-slate-500" /><h2 className="text-lg font-semibold text-slate-900">Purchase history</h2></div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="text-sm font-medium text-slate-700">Search<input value={historySearch} onChange={(e) => { setHistorySearch(e.target.value); setHistoryPage(1); }} placeholder="Receipt, invoice or supplier" className={field} /></label>
              <label className="text-sm font-medium text-slate-700">Supplier<select value={historySupplier} onChange={(e) => { setHistorySupplier(e.target.value); setHistoryPage(1); }} className={field}><option value="">All suppliers</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
              <label className="text-sm font-medium text-slate-700">Status<select value={historyStatus} onChange={(e) => { setHistoryStatus(e.target.value); setHistoryPage(1); }} className={field}><option value="">All statuses</option><option value="POSTED">Posted</option><option value="DRAFT">Draft</option><option value="VOIDED">Voided</option></select></label>
              <label className="text-sm font-medium text-slate-700">From<input type="date" value={historyFrom} onChange={(e) => { setHistoryFrom(e.target.value); setHistoryPage(1); }} className={field} /></label>
              <label className="text-sm font-medium text-slate-700">To<input type="date" value={historyTo} onChange={(e) => { setHistoryTo(e.target.value); setHistoryPage(1); }} className={field} /></label>
            </div>
          </div>
          {historyLoading ? <p className="px-4 py-8 text-center text-sm text-slate-500">Loading purchases...</p> : historyError ? <p role="alert" className="px-4 py-8 text-center text-sm text-red-700">{historyError} <button type="button" onClick={loadReceipts} className="font-semibold underline">Retry</button></p> : receipts.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">No purchases match these filters.</p> : <div className="divide-y divide-slate-100">
            {receipts.map((receipt) => <div key={receipt.id} className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-[1.2fr_1fr_1fr_7rem_auto] sm:items-center">
              <div><p className="font-semibold text-slate-900">{receipt.grn_number}</p><p className="text-xs text-slate-500">{String(receipt.receipt_date || '').slice(0, 10)}{receipt.invoice_number ? ` · Invoice ${receipt.invoice_number}` : ''}</p></div>
              <p className="text-slate-700">{receipt.supplier_name || 'Unknown supplier'}</p>
              <p className="text-slate-500">{receipt.line_count} item{Number(receipt.line_count) === 1 ? '' : 's'} · {paymentLabels[receipt.payment_method] || receipt.payment_method || 'On credit'}</p>
              <p className="font-semibold tabular-nums text-slate-900 sm:text-right">{receipt.total != null ? formatCurrency(receipt.total) : ''}</p>
              <div className="flex items-center gap-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${receipt.status === 'POSTED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{receipt.status}</span>{receipt.status === 'POSTED' && <Link className="text-xs font-medium text-blue-700 underline" href={`/admin/retail-purchase-returns?receipt=${receipt.id}`}>Return items</Link>}</div>
            </div>)}
          </div>}
          {historyTotal > 25 && <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm"><span>Page {historyPage} of {Math.ceil(historyTotal / 25)} · {historyTotal} purchases</span><div className="flex gap-2"><Button variant="outline" disabled={historyPage <= 1} onClick={() => setHistoryPage((page) => page - 1)}>Previous</Button><Button variant="outline" disabled={historyPage * 25 >= historyTotal} onClick={() => setHistoryPage((page) => page + 1)}>Next</Button></div></div>}
        </section>
      </div>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-slate-950/50 backdrop-blur-[2px]" />
          <Dialog.Content onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => { if (newSupplier) { e.preventDefault(); setNewSupplier(null); } else if (creating) { e.preventDefault(); setCreating(null); } }}
            className="fixed inset-0 z-[101] flex flex-col overflow-hidden bg-slate-50 shadow-2xl focus:outline-none sm:inset-3 sm:rounded-2xl lg:inset-5">

            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><Truck className="h-5 w-5" aria-hidden /></span>
                <div className="min-w-0"><Dialog.Title className="truncate text-lg font-bold text-slate-950">New purchase{supplierName ? ` from ${supplierName}` : ''}</Dialog.Title><Dialog.Description className="text-xs text-slate-500">Closing keeps this draft until you save or clear it.</Dialog.Description></div>
              </div>
              <div className="flex items-center gap-1">
                {lines.length > 0 && <button type="button" onClick={clearDraft} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-100">Clear</button>}
                <Dialog.Close asChild><button type="button" aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></Dialog.Close>
              </div>
            </div>

            <div className="grid gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:grid-cols-2 sm:px-6 lg:grid-cols-5">
              <div>
                <div className="flex items-center justify-between"><label htmlFor="receipt-supplier" className="text-xs font-semibold text-slate-600">Supplier</label>{can('suppliers.manage') && !newSupplier && <button type="button" onClick={() => setNewSupplier({ name: '', phone: '' })} className="text-xs font-semibold text-emerald-700 hover:underline">+ New</button>}</div>
                {newSupplier ? <div className="mt-1 flex gap-1">
                  <input autoFocus aria-label="New supplier name" value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveSupplier(); } }} placeholder="Name" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                  <input aria-label="New supplier phone" value={newSupplier.phone} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveSupplier(); } }} placeholder="Phone" className="w-24 rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                  <Button size="sm" className="h-auto" disabled={!newSupplier.name.trim()} onClick={saveSupplier}>Add</Button>
                  <button type="button" aria-label="Cancel new supplier" onClick={() => setNewSupplier(null)} className="rounded-lg px-1.5 text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
                </div> : <select id="receipt-supplier" value={supplierId} onChange={(e) => changeSupplier(e.target.value)} className={field}>
                  <option value="">Select supplier</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>}
              </div>
              <label className="text-xs font-semibold text-slate-600">Purchase order
                <select value={purchaseOrderId} onChange={(e) => setPurchaseOrderId(e.target.value)} disabled={!supplierId || !purchaseOrders.length} className={field}>
                  <option value="">{supplierId && !purchaseOrders.length ? 'No open orders' : 'Without an order'}</option>
                  {purchaseOrders.map((po) => <option key={po.id} value={po.id}>{po.po_number}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Supplier invoice no.<input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Optional" className={field} /></label>
              <label className="text-xs font-semibold text-slate-600">Invoice date<input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={field} /></label>
              <label className="text-xs font-semibold text-slate-600">Paid by
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={field}>
                  {Object.entries(paymentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>

            <div className="relative flex min-h-0 flex-1">
              <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
                <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] md:items-start">
                  <div className="relative">
                    <ScanLine className="absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden />
                    <input autoFocus aria-label="Scan barcode or SKU" value={scanCode} onChange={(e) => setScanCode(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && scanCode.trim()) { e.preventDefault(); handleScan(scanCode.trim()); setScanCode(''); } }}
                      placeholder="Scan barcode or type SKU + Enter" className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20" />
                  </div>
                  <ProductVariantPicker onPick={(variant) => pick(asMatch(variant))} placeholder="Search product by name" />
                  {canPrice && !purchaseOrderId && <Button variant="outline" className="h-[42px]" onClick={() => setCreating({ barcode: '' })}><PackagePlus className="mr-2 h-4 w-4" /> New product</Button>}
                </div>

                {poDetail && <p className="flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2 text-sm text-blue-900"><Package className="h-4 w-4" aria-hidden /> Receiving against {poDetail.po_number}. Only items on this order can be added; change the delivered quantities below.</p>}

                {!lines.length ? <div className="grid place-items-center rounded-2xl border-2 border-dashed border-slate-300 px-4 py-16 text-center">
                  <ScanLine className="h-10 w-10 text-slate-300" aria-hidden />
                  <p className="mt-3 font-semibold text-slate-700">Scan the first item</p>
                  <p className="mt-1 max-w-sm text-sm text-slate-500">Or search by name{canPrice ? '. Item not in the system yet? Scan it anyway, or press New product, and add it right here.' : '.'}</p>
                </div> : <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className={`hidden gap-3 border-b border-slate-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 lg:grid ${columns}`}>
                    <span>Item</span><span className="text-right">Qty</span>{canCost && <span className="text-right">Cost each</span>}<span className="text-right">Wholesale</span><span className="text-right">Retail</span>{canCost && <span className="text-right">Line total</span>}<span />
                  </div>
                  <div className="divide-y divide-slate-100">
                    {lines.map((l) => {
                      const ordered = l.purchase_order_line_id ? poDetail?.lines?.find((row) => Number(row.id) === Number(l.purchase_order_line_id)) : null;
                      const remaining = ordered ? Number(ordered.ordered_quantity) - Number(ordered.quantity_received) : null;
                      const received = receivedOf(l) || 0;
                      const cost = Number(l.unit_cost) || 0;
                      const margin = cost > 0 && Number(l.price) > 0 ? Math.round(((Number(l.price) - cost) / Number(l.price)) * 100) : null;
                      return <div key={l.local_id} className={`grid gap-3 px-4 py-3 ${columns} lg:items-start`}>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-900">{l.name}</p>
                          <p className="text-xs text-slate-500">{l.variant_name && l.variant_name !== 'Standard' ? l.variant_name : 'Standard'}
                            {ordered && <span className={received === remaining ? '' : 'font-semibold text-amber-700'}> · {remaining} left on order{received < remaining ? ` · ${remaining - received} short` : received > remaining ? ` · ${received - remaining} over` : ''}</span>}
                            {priceChanged(l) && <span className="font-semibold text-blue-700"> · new price</span>}
                          </p>
                        </div>
                        <label className="grid grid-cols-[6rem_1fr] items-center gap-2 text-xs font-medium text-slate-500 lg:block"><span className="lg:sr-only">Qty</span>
                          {l.tracking_mode === 'batch' ? <span className="block py-2 text-right text-sm font-semibold tabular-nums text-slate-900">{received}</span>
                            : <input aria-label={`Quantity for ${l.name}`} type="number" min="1" value={l.quantity} onChange={(e) => updateLine(l.local_id, { quantity: e.target.value })} onFocus={(e) => e.target.select()} className={cell} />}
                        </label>
                        {canCost && <label className="grid grid-cols-[6rem_1fr] items-center gap-2 text-xs font-medium text-slate-500 lg:block"><span className="lg:sr-only">Cost each</span>
                          <input aria-label={`Cost each for ${l.name}`} type="number" min="0" step="0.01" value={l.unit_cost} onChange={(e) => updateLine(l.local_id, { unit_cost: e.target.value })} onFocus={(e) => e.target.select()} className={cell} />
                        </label>}
                        <label className="grid grid-cols-[6rem_1fr] items-center gap-2 text-xs font-medium text-slate-500 lg:block"><span className="lg:sr-only">Wholesale</span>
                          <input aria-label={`Wholesale price for ${l.name}`} type="number" min="0" step="0.01" disabled={!canPrice || !l.priced} value={l.wholesale_price ?? ''} placeholder={l.priced ? 'None' : '…'} onChange={(e) => updateLine(l.local_id, { wholesale_price: e.target.value })} onFocus={(e) => e.target.select()} className={cell} />
                        </label>
                        <label className="grid grid-cols-[6rem_1fr] items-start gap-2 text-xs font-medium text-slate-500 lg:block"><span className="pt-2 lg:sr-only">Retail</span>
                          <span className="block">
                            <input aria-label={`Retail price for ${l.name}`} type="number" min="0" step="0.01" disabled={!canPrice || !l.priced} value={l.price ?? ''} placeholder={l.priced ? '' : '…'} onChange={(e) => updateLine(l.local_id, { price: e.target.value })} onFocus={(e) => e.target.select()} className={cell} />
                            {canCost && margin != null && <span className={`mt-1 block text-right text-[11px] font-semibold ${margin < 0 ? 'text-red-600' : margin < 10 ? 'text-amber-600' : 'text-emerald-700'}`}>{margin}% margin</span>}
                          </span>
                        </label>
                        {canCost && <p className="grid grid-cols-[6rem_1fr] items-center gap-2 text-xs font-medium text-slate-500 lg:block"><span className="lg:sr-only">Line total</span><span className="block py-2 text-right text-sm font-semibold tabular-nums text-slate-900">{formatCurrency(cost * received)}</span></p>}
                        <button type="button" aria-label={`Remove ${l.name} ${l.variant_name || ''}`} onClick={() => removeLine(l.local_id)} className="justify-self-end rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>

                        {l.tracking_mode === 'batch' && <div className="space-y-2 rounded-xl bg-slate-50 p-3 lg:col-span-full">
                          <p className="flex items-center gap-1 text-xs font-semibold text-slate-600"><Package className="h-3.5 w-3.5" /> Batch and expiry for each lot</p>
                          {l.batches.map((b, idx) => (
                            <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_11rem_7rem]">
                              <input aria-label={`Batch number ${idx + 1} for ${l.name}`} placeholder="Batch number" value={b.batch_number} onChange={(e) => updateBatch(l.local_id, idx, { batch_number: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                              <input aria-label={`Expiry date ${idx + 1} for ${l.name}`} type="date" value={b.expiry_date} onChange={(e) => updateBatch(l.local_id, idx, { expiry_date: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                              <input aria-label={`Quantity in batch ${idx + 1} for ${l.name}`} type="number" min="0" placeholder="Qty" value={b.quantity} onChange={(e) => updateBatch(l.local_id, idx, { quantity: Number(e.target.value) || 0 })} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-right text-sm" />
                            </div>
                          ))}
                          <button type="button" onClick={() => addBatchRow(l.local_id)} className="text-xs font-semibold text-emerald-700 hover:underline">+ Split into another batch</button>
                        </div>}
                        {l.tracking_mode === 'serial' && <div className="space-y-2 rounded-xl bg-slate-50 p-3 lg:col-span-full">
                          <div className="flex flex-wrap items-center gap-3">
                            <input aria-label={`Scan serial for ${l.name}`} value={l.serial_entry || ''} onChange={(e) => updateLine(l.local_id, { serial_entry: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSerial(l, l.serial_entry); } }} placeholder="Scan serial + Enter" className="min-w-48 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
                            <span role="status" className={`text-xs font-semibold ${l.serial_numbers.length === Number(l.quantity) ? 'text-emerald-700' : 'text-amber-700'}`}>{l.serial_numbers.length} / {l.quantity} serials</span>
                          </div>
                          {l.serial_numbers.length > 0 && <div className="flex flex-wrap gap-1">{l.serial_numbers.map((serial) => <button type="button" key={serial} aria-label={`Remove serial ${serial}`} onClick={() => updateLine(l.local_id, { serial_numbers: l.serial_numbers.filter((value) => value !== serial) })} className="rounded border border-slate-200 bg-white px-2 py-1 text-xs hover:border-red-200 hover:text-red-700">{serial} ×</button>)}</div>}
                        </div>}
                      </div>;
                    })}
                  </div>
                </div>}
              </div>

              {creating && <aside className="absolute inset-0 z-10 overflow-y-auto border-l border-slate-200 bg-white lg:static lg:w-[30rem] lg:shrink-0" aria-label="New product">
                <QuickProduct key={creating.barcode} initialBarcode={creating.barcode} canCost={canCost} notify={notify} onCancel={() => setCreating(null)}
                  onCreated={(created) => {
                    setLines((prev) => [...prev, ...created.map((row) => ({ local_id: `new-${row.variant_id}`, variant_id: row.variant_id, name: row.name, variant_name: row.variant_name,
                      tracking_mode: 'none', purchase_order_line_id: null, quantity: row.quantity, unit_cost: row.unit_cost,
                      price: row.price, wholesale_price: row.wholesale_price, orig_price: row.price, orig_wholesale: row.wholesale_price, priced: true, batches: [], serial_numbers: [] }))]);
                    setCreating(null);
                    notify(`${created[0].name} added to the catalog and this purchase.`, 'success');
                  }} />
              </aside>}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-slate-600">
                <span><strong className="text-slate-900">{lines.length}</strong> item{lines.length === 1 ? '' : 's'}</span>
                <span><strong className="text-slate-900">{units}</strong> unit{units === 1 ? '' : 's'}</span>
                <span>{paymentLabels[paymentMethod]}{paymentMethod === 'credit' && supplierName ? ` · owed to ${supplierName}` : ''}</span>
                {priceUpdates.length > 0 && <span className="font-semibold text-blue-700">{priceUpdates.length} selling price{priceUpdates.length === 1 ? '' : 's'} will change</span>}
              </div>
              <div className="flex items-center gap-4">
                {canCost && <p className="text-right"><span className="block text-xs text-slate-500">Total</span><span className="text-xl font-bold tabular-nums text-slate-950">{formatCurrency(total)}</span></p>}
                <Button className="h-11 px-6" disabled={busy} onClick={submit}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />} Save purchase</Button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </AdminLayout>
  );
}

const blankRow = (barcode = '') => ({ key: Math.random().toString(36).slice(2), variant_name: '', barcode, quantity: 1, cost: '', wholesale: '', price: '' });

/** Adds a product to the catalog without leaving the purchase; its rows come back as purchase lines. */
function QuickProduct({ initialBarcode, canCost, notify, onCancel, onCreated }) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [rows, setRows] = useState([blankRow(initialBarcode)]);
  const [categories, setCategories] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { apiJson('/api/admin/categories').then((d) => setCategories(d.categories || [])).catch(() => {}); }, []);
  const update = (key, patch) => setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const several = rows.length > 1;

  async function save(event) {
    event.preventDefault();
    if (several && rows.some((row) => !row.variant_name.trim())) return notify('Name each size or colour, or remove the empty row.', 'warning');
    if (rows.some((row) => !(Number(row.quantity) > 0))) return notify('Each row needs a quantity received.', 'warning');
    setBusy(true);
    try {
      const variant = (row) => ({ variant_name: row.variant_name.trim(), price: row.price, wholesale_price: row.wholesale, barcode: row.barcode.trim() });
      const body = { name: name.trim(), category_id: categoryId || null, brand: brand.trim(), ...(several ? { variants: rows.map(variant) } : { price: rows[0].price, wholesale_price: rows[0].wholesale, barcode: rows[0].barcode.trim() }) };
      const result = await apiJson('/api/admin/commerce/products', { method: 'POST', body: JSON.stringify(body) });
      onCreated(rows.map((row, index) => ({
        variant_id: result.variant_ids[index], name: name.trim(), variant_name: several ? row.variant_name.trim() : 'Standard',
        quantity: row.quantity, unit_cost: row.cost === '' ? 0 : row.cost, price: row.price, wholesale_price: row.wholesale,
      })));
    } catch (e) { notify(e.error || 'Could not add the product.', 'error'); }
    finally { setBusy(false); }
  }

  return <form onSubmit={save} className="flex min-h-full flex-col">
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div><h3 className="font-bold text-slate-950">New product</h3><p className="text-xs text-slate-500">Saved to the catalog and added to this purchase.</p></div>
      <button type="button" aria-label="Close new product" onClick={onCancel} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
    </div>
    <div className="flex-1 space-y-4 px-5 py-4">
      <label className="block text-xs font-semibold text-slate-600">Product name<input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bunny hair clip" className={`${field} text-base`} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-semibold text-slate-600">Category<select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}><option value="">Uncategorized</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-600">Brand<input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Optional" className={field} /></label>
      </div>
      {rows.map((row, index) => <fieldset key={row.key} className="space-y-3 rounded-xl border border-slate-200 p-3">
        {several && <div className="flex items-center gap-2">
          <input aria-label={`Size or colour ${index + 1}`} required value={row.variant_name} onChange={(e) => update(row.key, { variant_name: e.target.value })} placeholder={index === 0 ? 'Size / colour, e.g. Pink' : 'e.g. Blue'} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold" />
          <button type="button" aria-label={`Remove row ${index + 1}`} onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
        </div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Barcode<input value={row.barcode} onChange={(e) => update(row.key, { barcode: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} placeholder="Blank = new code" className={`${field} font-mono`} /></label>
          <label className="text-xs font-semibold text-slate-600">Qty received<input required type="number" min="1" value={row.quantity} onChange={(e) => update(row.key, { quantity: e.target.value })} className={`${field} text-right`} /></label>
        </div>
        <div className={`grid gap-3 ${canCost ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {canCost && <label className="text-xs font-semibold text-slate-600">Cost each<input type="number" min="0" step="0.01" value={row.cost} onChange={(e) => update(row.key, { cost: e.target.value })} className={`${field} text-right`} /></label>}
          <label className="text-xs font-semibold text-slate-600">Wholesale<input type="number" min="0" step="0.01" value={row.wholesale} onChange={(e) => update(row.key, { wholesale: e.target.value })} placeholder="Optional" className={`${field} text-right`} /></label>
          <label className="text-xs font-semibold text-slate-600">Retail price<input required type="number" min="0" step="0.01" value={row.price} onChange={(e) => update(row.key, { price: e.target.value })} className={`${field} text-right`} /></label>
        </div>
      </fieldset>)}
      <button type="button" onClick={() => setRows((prev) => [...prev, { ...blankRow(), cost: prev.at(-1).cost, wholesale: prev.at(-1).wholesale, price: prev.at(-1).price }])} className="text-sm font-semibold text-emerald-700 hover:underline">+ {several ? 'Add another size / colour' : 'Comes in sizes or colours'}</button>
    </div>
    <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 bg-white px-5 py-3">
      <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      <Button type="submit" disabled={busy || !name.trim()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Add to purchase</Button>
    </div>
  </form>;
}
