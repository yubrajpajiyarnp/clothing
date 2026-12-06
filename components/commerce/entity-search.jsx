'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useCommerceSearch } from './use-commerce-search';

const GROUP_LABEL = {
  products: 'Products',
  serials: 'Serials',
  batches: 'Batches',
  customers: 'Customers',
  sales: 'Sales',
  online_orders: 'Online orders',
  returns: 'Returns',
  payments: 'Payments',
  warranty_claims: 'Warranty claims',
  supplier_rmas: 'Supplier RMAs',
  repair_jobs: 'Repair jobs',
  collections: 'Collections',
  expenses: 'Expenses',
  journals: 'Journals',
  goods_receipts: 'Goods receipts',
  purchase_orders: 'Purchase orders',
  purchase_returns: 'Purchase returns',
  transfers: 'Transfers',
  stock_counts: 'Stock counts',
  suppliers: 'Suppliers',
  categories: 'Categories',
  catalog_products: 'Products',
};

const money = (value) => {
  if (value == null || value === '') return '';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  return `Rs ${amount.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

function groupLabel(key) {
  return GROUP_LABEL[key] || String(key || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function resultTitle(row) {
  const name = row.title || row.sku || `#${row.id}`;
  if (row.variant_name && row.variant_name !== 'Standard') return `${name} · ${row.variant_name}`;
  return name;
}

function resultMeta(row, groupKey) {
  const bits = [];
  if (row.exact_match) bits.push('Exact match');
  if (groupKey === 'products') {
    if (row.sku) bits.push(row.sku);
    if (row.available_stock != null) bits.push(`${Number(row.available_stock)} in stock`);
  } else if (groupKey === 'customers' || groupKey === 'suppliers') {
    if (row.phone) bits.push(row.phone);
  } else if (groupKey === 'sales' || groupKey === 'online_orders') {
    if (row.status) bits.push(String(row.status).replaceAll('_', ' '));
    const total = money(row.grand_total ?? row.total);
    if (total) bits.push(total);
  } else if (groupKey === 'expenses' || groupKey === 'collections') {
    if (row.category || row.customer_name) bits.push(row.category || row.customer_name);
    const total = money(row.amount);
    if (total) bits.push(total);
  } else if (row.status) {
    bits.push(String(row.status).replaceAll('_', ' '));
  } else if (row.phone) {
    bits.push(row.phone);
  } else if (row.sku) {
    bits.push(row.sku);
  }
  return bits.join(' · ');
}

export default function EntitySearch({ query, open, onSelect }) {
  const [continuation, setContinuation] = useState({ query: '', group: '', page: 1 });
  const current = continuation.query === query ? continuation : { group: '', page: 1 };
  const { groups, loading, error } = useCommerceSearch(query, { enabled: open && !!query.trim(), ...current });
  if (!query.trim()) return null;
  const visible = (groups || []).filter((group) => (group.results || []).length > 0);
  return <section className="erp-command-section" aria-label="Matching records" aria-busy={loading}>
    {error && <p role="alert" className="erp-command-empty">{error}</p>}
    {loading && !visible.length && <p role="status" className="erp-command-empty">Searching…</p>}
    {visible.map((group) => {
      const label = groupLabel(group.key);
      return <div key={group.key} className="erp-command-group">
        <h3>{label}</h3>
        {group.results.map((row) => {
          const meta = resultMeta(row, group.key);
          return <Link key={`${group.key}-${row.id}`} href={row.href} onClick={onSelect}>
            <span>{resultTitle(row)}</span>
            {meta ? <small>{meta}</small> : <small>{label}</small>}
          </Link>;
        })}
        {group.has_more && <button type="button" className="erp-command-more" onClick={() => setContinuation({ query, group: group.key, page: group.page + 1 })}>More {label.toLowerCase()}</button>}
      </div>;
    })}
  </section>;
}
