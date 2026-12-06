'use client';

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { useParams, useRouter, usePathname } from 'next/navigation';
import { ArrowLeft, Loader2, Search } from 'lucide-react';
import AdminLayout from '@/components/admin/admin-layout';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/lib/auth-context';
import { friendlyFromError } from '@/lib/friendly-message';

// One plain choice per item instead of separate condition and disposition lists.
// `restock` marks an opened item going back on sale: it needs permission or a manager PIN.
const OUTCOMES = {
  shelf: { label: 'Back on the shelf (unopened, fine)', condition: 'UNOPENED', disposition: 'RETURN_TO_SELLABLE' },
  opened_shelf: { label: 'Opened but fine, back on the shelf', condition: 'OPENED', disposition: 'RETURN_TO_SELLABLE', restock: true },
  aside: { label: 'Keep aside to check (opened or unsure)', condition: 'OPENED', disposition: 'QUARANTINE' },
  damaged: { label: 'Damaged or faulty, throw away', condition: 'DEFECTIVE', disposition: 'WRITE_OFF' },
  expired: { label: 'Expired, throw away', condition: 'EXPIRED', disposition: 'WRITE_OFF' },
  keep: { label: 'Customer keeps it (refund only)', condition: 'OTHER', disposition: 'NO_STOCK_RETURN', restock: true },
};
const REFUND_METHODS = { cash: 'Cash from the drawer', online: 'Online / bank transfer', store_credit: 'Store credit', ar_reduction: 'Take it off what the customer owes' };

const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function defaultLineState(line) {
  return {
    include: false,
    quantity: line.returnableQuantity,
    outcome: 'shelf',
    batch_id: line.batches.length === 1 ? line.batches[0].batch_id : '',
  };
}

export default function RetailReturnPage() {
  const { id } = useParams();
  const router = useRouter();
  const prefix = usePathname().startsWith('/cashier') ? '/cashier' : '/admin';
  const { addToast } = useToast();
  const { user } = useAuth();
  const isManager = ['admin', 'manager'].includes(user?.role);
  const notify = (description, variant = 'default') => addToast({ description, variant, duration: variant === 'error' ? 6000 : 3000 });

  const [capabilities, setCapabilities] = useState({});
  const can = (key) => !!capabilities[key];

  const [data, setData] = useState(undefined); // { sale, lines, return_pin_above }
  const [lineState, setLineState] = useState({}); // { [lineId]: {...} }
  const [mode, setMode] = useState('refund'); // 'refund' | 'exchange'
  const [refundMethod, setRefundMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [withoutReceipt, setWithoutReceipt] = useState(false);
  const [approver, setApprover] = useState({ username: '', pin: '' });
  const [approvalAsked, setApprovalAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const attemptKey = useRef(uid());
  const returnIdRef = useRef(null);
  const [recovery, setRecovery] = useState(null);
  const searchSequence = useRef(0);

  // exchange-only: new items
  const [newLines, setNewLines] = useState([]); // [{variant_id, name, variant_name, unit_price, quantity}]
  const [newTotal, setNewTotal] = useState(null); // server quote, with VAT and offers
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState([]);
  const [settlementMethod, setSettlementMethod] = useState('cash');
  const [differenceBack, setDifferenceBack] = useState('cash');
  const [cashTendered, setCashTendered] = useState('');

  useEffect(() => {
    apiJson('/api/auth/capabilities').then((d) => setCapabilities(d.capabilities || {})).catch(() => {});
    apiJson(`/api/admin/retail-sales/${id}/returnable`).then((d) => {
      setData(d);
      // Unpaid credit can only come off what the customer owes.
      if (Number(d.sale.amount_due) > 0 && Number(d.sale.amount_paid) <= 0) setRefundMethod('ar_reduction');
      const init = {};
      for (const l of d.lines) init[l.id] = defaultLineState(l);
      setLineState(init);
    }).catch((e) => { setData(null); notify(friendlyFromError(e, 'load_failed').description, 'error'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleLine = (lineId, patch) => {
    // A draft from a failed attempt holds the old lines; start a fresh one.
    returnIdRef.current = null;
    setLineState((prev) => ({ ...prev, [lineId]: { ...prev[lineId], ...patch } }));
  };

  const returnEverything = () => {
    returnIdRef.current = null;
    setLineState((prev) => Object.fromEntries(data.lines.map((l) => [l.id, { ...prev[l.id], include: l.returnableQuantity > 0, quantity: l.returnableQuantity }])));
  };

  const selectedLines = useMemo(() => {
    if (!data) return [];
    return data.lines
      .filter((l) => lineState[l.id]?.include && Number(lineState[l.id]?.quantity) > 0)
      .map((l) => ({ line: l, state: lineState[l.id] }));
  }, [data, lineState]);

  const returnLinesPayload = () => selectedLines.map(({ line, state }) => ({
    original_sale_line_id: line.id,
    quantity: Number(state.quantity),
    condition: OUTCOMES[state.outcome].condition,
    disposition: OUTCOMES[state.outcome].disposition,
    batch_id: state.batch_id || undefined,
  }));

  const estimatedRefund = useMemo(() => selectedLines.reduce((sum, { line, state }) => {
    const perUnit = line.allocation?.perUnitRefund || 0;
    return sum + perUnit * Number(state.quantity || 0);
  }, 0), [selectedLines]);

  const needsRestock = selectedLines.some(({ state }) => OUTCOMES[state.outcome].restock);
  const offShelf = selectedLines.some(({ state }) => OUTCOMES[state.outcome].disposition !== 'RETURN_TO_SELLABLE');
  const exchangeTotal = newTotal ?? 0;
  const payout = mode === 'exchange' ? Math.max(0, estimatedRefund - exchangeTotal) : estimatedRefund;
  // Mirrors the server rule; the server still decides.
  const needsPin = !isManager && selectedLines.length > 0 && (approvalAsked || offShelf || (needsRestock && !can('retail_return.non_resellable'))
    || payout > Number(data?.return_pin_above ?? 0) + 0.005);

  const searchProducts = useCallback(async (val) => {
    setProductQuery(val);
    const sequence = ++searchSequence.current;
    if (val.trim().length < 2) return setProductResults([]);
    try {
      const d = await apiJson('/api/admin/commerce/search?group=products&limit=8&q=' + encodeURIComponent(val));
      if (sequence === searchSequence.current) setProductResults((d.groups[0]?.results || []).map((v) => ({ variantId: v.id, productName: v.title, variantName: v.variant_name, sku: v.sku, price: Number(v.price) })));
    } catch { if (sequence === searchSequence.current) setProductResults([]); }
  }, []);

  // The shelf price leaves out VAT and offers, so ask the server for the real total.
  useEffect(() => {
    if (!newLines.length) { setNewTotal(null); return; }
    const controller = new AbortController();
    apiJson('/api/admin/commerce/quote', {
      method: 'POST', signal: controller.signal,
      body: JSON.stringify({ lines: newLines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity })), customer_id: data?.sale?.customer_id || null }),
    }).then((q) => setNewTotal(Number(q.total))).catch(() => {});
    return () => controller.abort();
  }, [newLines, data]);

  const addNewLine = (row) => {
    setNewLines((prev) => {
      const existing = prev.find((l) => l.variant_id === row.variantId);
      if (existing) return prev.map((l) => l.variant_id === row.variantId ? { ...l, quantity: l.quantity + 1 } : l);
      return [...prev, { variant_id: row.variantId, name: row.productName, variant_name: row.variantName, unit_price: row.price, quantity: 1 }];
    });
    setProductQuery('');
    setProductResults([]);
  };

  const approvalBody = () => (needsPin ? { approver_username: approver.username, approver_pin: approver.pin } : {});

  const failed = (e) => {
    if (e.recovery) setRecovery(e.recovery);
    if (e.code === 'approval_required') setApprovalAsked(true);
    setApprover((current) => ({ ...current, pin: '' }));
    notify(friendlyFromError(e, 'save_failed').description, 'error');
  };

  const checkCommon = () => {
    if (!selectedLines.length) return 'Tick at least one item to return.';
    if (needsPin && (!approver.username.trim() || !approver.pin)) return 'Ask a manager or owner to enter their username and PIN below.';
    return '';
  };

  const submitReturn = async () => {
    const problem = checkCommon() || (withoutReceipt && !reason.trim() ? 'Enter a reason for the missing receipt.' : '');
    if (problem) return notify(problem, 'error');
    setBusy(true);
    try {
      const created = returnIdRef.current ? { retail_return: { id: returnIdRef.current } } : await apiJson('/api/admin/retail-returns', {
        method: 'POST',
        body: JSON.stringify({
          original_sale_id: data.sale.id,
          reason,
          without_receipt: withoutReceipt,
          lines: returnLinesPayload(),
        }),
      });
      const returnId = created.retail_return.id;
      returnIdRef.current = returnId;
      await apiJson(`/api/admin/retail-returns/${returnId}/post`, {
        method: 'POST',
        body: JSON.stringify({
          refund_method: refundMethod,
          allow_non_resellable: needsRestock,
          idempotency_key: attemptKey.current,
          ...approvalBody(),
        }),
      });
      notify('Return done.');
      router.push(`${prefix}/retail-sales-history/${data.sale.id}`);
    } catch (e) { failed(e); }
    finally { setBusy(false); }
  };

  const submitExchange = async () => {
    const problem = checkCommon() || (!newLines.length ? 'Add at least one item the customer is taking instead.' : '');
    if (problem) return notify(problem, 'error');
    setBusy(true);
    try {
      const result = await apiJson('/api/admin/retail-exchanges', {
        method: 'POST',
        body: JSON.stringify({
          original_sale_id: data.sale.id,
          reason,
          return_lines: returnLinesPayload(),
          new_sale_lines: newLines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity })),
          difference_back: data.sale.customer_id ? differenceBack : 'cash',
          settlement_method: settlementMethod,
          cash_tendered: settlementMethod === 'cash' && cashTendered !== '' ? Number(cashTendered) : undefined,
          allow_non_resellable: needsRestock,
          idempotency_key: attemptKey.current,
          ...approvalBody(),
        }),
      });
      notify('Exchange done.');
      router.push(`${prefix}/retail-sales-history/${result.retail_exchange.new_sale_id}`);
    } catch (e) { failed(e); }
    finally { setBusy(false); }
  };

  if (data === undefined) {
    return <AdminLayout><div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div></AdminLayout>;
  }
  if (!data) {
    return <AdminLayout><div className="p-6 text-center text-gray-500">Could not load this sale for return.</div></AdminLayout>;
  }

  const { sale, lines } = data;
  const owed = Number(sale.amount_due) > 0;
  const field = 'w-full mt-1 border border-gray-300 rounded-lg px-2 py-1.5';
  const extraToPay = Math.max(0, exchangeTotal - estimatedRefund);

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        {recovery && <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          Return {recovery.return_number} is done{Number(recovery.cash_refunded) > 0 ? ` and ${formatCurrency(recovery.cash_refunded)} was refunded in cash` : Number(recovery.store_credit_issued) > 0 ? ` and ${formatCurrency(recovery.store_credit_issued)} is on the customer's store credit` : ''}, but the new item could not be sold. Fix the problem above and press Complete exchange again, or ring the new item up in Billing.
        </div>}
        <button onClick={() => router.back()} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <h1 className="text-xl font-bold text-gray-900 sm:text-2xl">Return or exchange · {sale.sale_number || `Sale #${sale.id}`}</h1>
          <p className="text-sm text-gray-500">{sale.customer_name || 'Walk-in customer'}{owed ? ` · still owes ${formatCurrency(sale.amount_due)}` : ''}</p>

          <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-gray-100 p-1 max-w-sm">
            <button type="button" onClick={() => setMode('refund')} className={`rounded-md py-1.5 text-sm font-semibold ${mode === 'refund' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}>Give money back</button>
            <button type="button" onClick={() => setMode('exchange')} className={`rounded-md py-1.5 text-sm font-semibold ${mode === 'exchange' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}>Swap for another item</button>
          </div>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2">
            <h2 className="text-sm font-semibold text-gray-700">1. What is the customer bringing back?</h2>
            <button type="button" onClick={returnEverything} className="text-sm font-semibold text-pink-700 hover:underline">Return everything</button>
          </div>
          <div className="divide-y divide-gray-100">
            {lines.map((l) => {
              const st = lineState[l.id];
              if (!st) return null;
              return (
                <div key={l.id} className="p-4">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={st.include}
                      disabled={l.returnableQuantity <= 0}
                      onChange={(e) => toggleLine(l.id, { include: e.target.checked })}
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <div className="flex justify-between gap-2">
                        <div>
                          <div className="font-medium text-gray-900">{l.product_name_snapshot}</div>
                          <div className="text-xs text-gray-500">{[l.variant_name_snapshot, l.sku_snapshot].filter(Boolean).join(' · ')}</div>
                        </div>
                        <div className="text-right text-sm text-gray-500">{l.returnableQuantity <= 0 ? 'Already returned' : `${l.returnableQuantity} of ${l.quantity} can come back`}</div>
                      </div>
                    </div>
                  </label>

                  {st.include && (
                    <div className="mt-3 ml-7 grid grid-cols-1 sm:grid-cols-[6rem_1fr_auto] gap-2 text-sm">
                      <label className="block">
                        <span className="text-xs text-gray-500">How many</span>
                        <input
                          type="number" min="1" max={l.returnableQuantity} value={st.quantity}
                          onChange={(e) => toggleLine(l.id, { quantity: Math.min(l.returnableQuantity, Math.max(1, Number(e.target.value) || 1)) })}
                          className={field}
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs text-gray-500">What happens to it?</span>
                        <select value={st.outcome} onChange={(e) => toggleLine(l.id, { outcome: e.target.value })} className={field}>
                          {Object.entries(OUTCOMES).map(([key, o]) => <option key={key} value={key}>{o.label}</option>)}
                        </select>
                      </label>
                      {l.batches.length > 1 && (
                        <label className="block">
                          <span className="text-xs text-gray-500">Which batch</span>
                          <select value={st.batch_id} onChange={(e) => toggleLine(l.id, { batch_id: e.target.value })} className={field}>
                            <option value="">Choose…</option>
                            {l.batches.map((b) => (
                              <option key={b.batch_id} value={b.batch_id} disabled={b.returnableQuantity <= 0}>
                                {b.batch_number} ({b.returnableQuantity} left)
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {mode === 'exchange' && (
          <div className="rounded-2xl border border-gray-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-gray-700 mb-2">2. What is the customer taking instead?</h2>
            <div className="relative mb-3">
              <div className="flex items-center gap-2 border border-gray-300 rounded-lg px-2">
                <Search className="w-4 h-4 text-gray-400" />
                <input
                  value={productQuery}
                  onChange={(e) => searchProducts(e.target.value)}
                  placeholder="Search or scan the new item…"
                  className="w-full py-1.5 text-sm outline-none"
                />
              </div>
              {productResults.length > 0 && (
                <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                  {productResults.map((r) => (
                    <button key={r.variantId} type="button" onClick={() => addNewLine(r)} className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex justify-between">
                      <span>{r.productName} {r.variantName ? `· ${r.variantName}` : ''}</span>
                      <span className="text-gray-500">{formatCurrency(r.price)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {newLines.length === 0 ? (
              <p className="text-sm text-gray-400">No new items yet.</p>
            ) : (
              <div className="space-y-2">
                {newLines.map((l) => (
                  <div key={l.variant_id} className="flex items-center justify-between text-sm">
                    <span>{l.name} {l.variant_name ? `· ${l.variant_name}` : ''}</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number" min="1" value={l.quantity}
                        onChange={(e) => setNewLines((prev) => prev.map((x) => x.variant_id === l.variant_id ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x))}
                        className="w-16 border border-gray-300 rounded px-1.5 py-1"
                      />
                      <span className="w-20 text-right">{formatCurrency(l.unit_price * l.quantity)}</span>
                      <button type="button" aria-label={`Remove ${l.name}`} onClick={() => setNewLines((prev) => prev.filter((x) => x.variant_id !== l.variant_id))} className="text-gray-400 hover:text-red-500">×</button>
                    </div>
                  </div>
                ))}
                <div className="flex justify-between font-semibold pt-2 border-t border-gray-100">
                  <span>New items total (with VAT and offers)</span><span>{newTotal == null ? '…' : formatCurrency(newTotal)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-gray-700">{mode === 'exchange' ? '3. Settle up' : '2. Give the money back'}</h2>
          {mode === 'refund' && can('retail_return.without_receipt') && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={withoutReceipt} onChange={(e) => setWithoutReceipt(e.target.checked)} /><span>Customer does not have the receipt (the sale was found another way). A reason is required.</span></label>}
          <label className="block text-sm">
            <span className="text-gray-500">Reason {withoutReceipt ? '(required)' : '(optional)'}</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong shade" className={field} />
          </label>

          {mode === 'refund' ? (
            <>
              <div className="flex justify-between text-base font-bold">
                <span>Customer gets back</span><span>{formatCurrency(estimatedRefund)}</span>
              </div>
              <label className="block text-sm">
                <span className="text-gray-500">How</span>
                <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)} className={field}>
                  <option value="cash">{REFUND_METHODS.cash}</option>
                  <option value="online">{REFUND_METHODS.online}</option>
                  {sale.customer_id && <option value="store_credit">{REFUND_METHODS.store_credit}</option>}
                  {owed && <option value="ar_reduction">{REFUND_METHODS.ar_reduction}</option>}
                </select>
              </label>
            </>
          ) : (
            <>
              <div className="flex justify-between text-sm text-gray-600">
                <span>Value of items coming back</span><span>{formatCurrency(estimatedRefund)}</span>
              </div>
              {newTotal != null && (extraToPay > 0.005 ? (
                <>
                  <div className="flex justify-between text-base font-bold"><span>Customer pays</span><span>{formatCurrency(extraToPay)}</span></div>
                  <label className="block text-sm">
                    <span className="text-gray-500">Paid by</span>
                    <select value={settlementMethod} onChange={(e) => setSettlementMethod(e.target.value)} className={field}>
                      <option value="cash">Cash</option>
                      <option value="online">Online / bank transfer</option>
                      {can('retail_sale.credit') && sale.customer_id && <option value="credit">On credit</option>}
                    </select>
                  </label>
                  {settlementMethod === 'cash' && <label className="block text-sm"><span className="text-gray-500">Cash handed over</span><input type="number" min="0" step="0.01" value={cashTendered} onChange={(e) => setCashTendered(e.target.value)} placeholder={extraToPay.toFixed(2)} className={field} /></label>}
                </>
              ) : (
                <>
                  <div className="flex justify-between text-base font-bold"><span>{payout > 0.005 ? 'Customer gets back' : 'Even swap'}</span><span>{formatCurrency(payout)}</span></div>
                  {payout > 0.005 && (sale.customer_id ? (
                    <label className="block text-sm">
                      <span className="text-gray-500">Give the difference as</span>
                      <select value={differenceBack} onChange={(e) => setDifferenceBack(e.target.value)} className={field}>
                        <option value="cash">Cash from the drawer</option>
                        <option value="store_credit">Store credit for next time</option>
                      </select>
                    </label>
                  ) : <p className="text-xs text-gray-500">Walk-in customer: hand the difference back in cash.</p>)}
                </>
              ))}
            </>
          )}

          {needsPin && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">Manager or owner approval</p>
              <p className="text-xs">{offShelf ? 'An item is not going back on the shelf.' : needsRestock ? 'An opened item is going back on sale.' : `More than ${formatCurrency(data.return_pin_above)} is going back to the customer.`}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Manager or owner username" placeholder="Username" autoComplete="off" value={approver.username} onChange={(e) => setApprover((a) => ({ ...a, username: e.target.value }))} className="h-10 rounded-lg border border-amber-400 px-2" />
                <input aria-label="Their PIN" placeholder="PIN" type="password" inputMode="numeric" autoComplete="off" value={approver.pin} onChange={(e) => setApprover((a) => ({ ...a, pin: e.target.value }))} className="h-10 rounded-lg border border-amber-400 px-2" />
              </div>
            </div>
          )}

          <Button className="w-full" disabled={busy || (mode === 'exchange' && newLines.length > 0 && newTotal == null)} onClick={mode === 'refund' ? submitReturn : submitExchange}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null} {mode === 'refund' ? 'Complete return' : 'Complete exchange'}
          </Button>
        </div>
      </div>
    </AdminLayout>
  );
}
