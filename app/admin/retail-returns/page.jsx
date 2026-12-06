'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import AdminLayout from '@/components/admin/admin-layout';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';

const METHOD = { cash: 'Cash', online: 'Online', store_credit: 'Store credit', ar_reduction: 'Off what they owe' };
const SETTLED = { cash: 'Customer paid cash', online: 'Customer paid online', credit: 'Put on credit', cash_back: 'Cash given back', store_credit_retained: 'Kept as store credit', none: 'Even swap' };
const when = (value) => (value ? new Date(value).toLocaleString() : '—');
const saleLink = (id, label) => <Link href={`/admin/retail-sales-history/${id}`} className="text-blue-700 hover:underline">{label || `#${id}`}</Link>;

export default function RetailReturnsReportPage() {
  const [rows, setRows] = useState(undefined);
  const [exchanges, setExchanges] = useState([]);

  useEffect(() => {
    apiJson('/api/admin/retail-returns').then((d) => setRows(d.retail_returns || [])).catch(() => setRows([]));
    apiJson('/api/admin/retail-exchanges').then((d) => setExchanges(d.retail_exchanges || [])).catch(() => {});
  }, []);

  const exchangeReturnIds = new Set(exchanges.map((e) => Number(e.return_id)));
  const refunds = (rows || []).filter((r) => !exchangeReturnIds.has(Number(r.id)));
  const totalRefunded = refunds.reduce((s, r) => s + Number(r.refund_total || 0), 0);
  const th = 'text-left px-4 py-2';

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 space-y-4">
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Returns &amp; Exchanges</h1>

        <div className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-wrap gap-6">
          <div><p className="text-xs uppercase text-gray-500">Refunds</p><p className="text-lg font-bold text-gray-900">{rows ? refunds.length : '—'}</p></div>
          <div><p className="text-xs uppercase text-gray-500">Total refunded</p><p className="text-lg font-bold text-gray-900">{formatCurrency(totalRefunded)}</p></div>
          <div><p className="text-xs uppercase text-gray-500">Exchanges</p><p className="text-lg font-bold text-gray-900">{exchanges.length}</p></div>
        </div>
        <p className="text-sm text-gray-500">To start a return, open the sale from Sales and press Return or exchange.</p>

        <section className="rounded-2xl border border-gray-200 bg-white overflow-x-auto">
          <h2 className="px-4 pt-3 text-sm font-semibold text-gray-700">Refunds</h2>
          {rows === undefined ? (
            <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
          ) : refunds.length === 0 ? (
            <div className="text-center text-sm text-gray-500 py-10">No refunds yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr><th className={th}>Credit note</th><th className={th}>Sale</th><th className={th}>Customer</th><th className={th}>Why</th><th className={th}>How</th><th className="text-right px-4 py-2">Refund</th><th className={th}>When</th></tr>
              </thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50">
                    <td className="px-4 py-2 font-medium text-gray-900">{r.return_number}</td>
                    <td className="px-4 py-2">{saleLink(r.original_sale_id, r.sale_number)}</td>
                    <td className="px-4 py-2 text-gray-600">{r.customer_name || 'Walk-in'}</td>
                    <td className="px-4 py-2 text-gray-600">{r.reason || '—'}</td>
                    <td className="px-4 py-2 text-gray-600">{METHOD[r.refund_method] || r.refund_method}</td>
                    <td className="px-4 py-2 text-right font-semibold text-gray-900">{formatCurrency(r.refund_total)}</td>
                    <td className="px-4 py-2 text-gray-600">{when(r.posted_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white overflow-x-auto">
          <h2 className="px-4 pt-3 text-sm font-semibold text-gray-700">Exchanges</h2>
          {exchanges.length === 0 ? (
            <div className="text-center text-sm text-gray-500 py-10">No exchanges yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr><th className={th}>Old sale</th><th className="text-right px-4 py-2">Brought back</th><th className={th}>New sale</th><th className="text-right px-4 py-2">Took</th><th className={th}>Settled</th><th className={th}>When</th></tr>
              </thead>
              <tbody>
                {exchanges.map((e) => (
                  <tr key={e.id} className="border-t border-gray-100 hover:bg-gray-50">
                    <td className="px-4 py-2">{saleLink(e.original_sale_id, e.original_sale_number)}</td>
                    <td className="px-4 py-2 text-right">{formatCurrency(e.refund_total)}</td>
                    <td className="px-4 py-2">{saleLink(e.new_sale_id, e.new_sale_number)}</td>
                    <td className="px-4 py-2 text-right">{formatCurrency(e.new_sale_total)}</td>
                    <td className="px-4 py-2 text-gray-600">{SETTLED[e.settlement_method] || e.settlement_method}</td>
                    <td className="px-4 py-2 text-gray-600">{when(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
