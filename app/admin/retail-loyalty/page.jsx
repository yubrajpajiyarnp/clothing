'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';

const DEFAULT_TIERS = [
  { name: 'STANDARD', threshold: 0, multiplier: 1 },
  { name: 'SILVER', threshold: 20000, multiplier: 1.25 },
  { name: 'GOLD', threshold: 50000, multiplier: 1.5 },
  { name: 'VIP', threshold: 150000, multiplier: 2 },
];

const money = (value) => formatCurrency(Number(value) || 0);
const pts = (value) => `${Number(value || 0).toLocaleString('en-NP')} pts`;
const field = 'mt-1.5 h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-900';
const ghostBtn = 'rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-gray-800 hover:border-pink-500 hover:text-pink-700 disabled:opacity-45';

function exampleEarn(settings, spend = 1000) {
  const rate = Number(settings.earnRateAmount) || 100;
  const base = Math.floor(spend / rate);
  return settings.tiers.map((tier) => ({
    ...tier,
    points: Math.floor(base * Number(tier.multiplier || 1)),
  }));
}

export default function RetailLoyaltySettingsPage() {
  const [settings, setSettings] = useState(null);
  const [stats, setStats] = useState(null);
  const [audit, setAudit] = useState([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => apiJson('/api/admin/retail-loyalty/settings')
    .then((result) => {
      setSettings({ ...result.settings, tiers: result.settings.tiers?.length ? result.settings.tiers : DEFAULT_TIERS });
      setStats(result.stats || null);
      setAudit(result.audit || []);
    })
    .catch((e) => setError(e.error || e.message));

  useEffect(() => { load(); }, []);

  const update = (key, value) => { setSettings((current) => ({ ...current, [key]: value })); setSaved(false); };
  const updateTier = (index, key, value) => {
    setSettings((current) => ({
      ...current,
      tiers: current.tiers.map((tier, i) => i === index ? { ...tier, [key]: value } : tier),
    }));
    setSaved(false);
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      const result = await apiJson('/api/admin/retail-loyalty/settings', {
        method: 'PUT',
        body: JSON.stringify({
          earnRateAmount: Number(settings.earnRateAmount),
          pointsPerCurrency: Number(settings.pointsPerCurrency),
          redeemMaxPercent: Number(settings.redeemMaxPercent),
          enabled: !!settings.enabled,
          tiers: settings.tiers.map((tier) => ({
            name: tier.name,
            threshold: Number(tier.threshold),
            multiplier: Number(tier.multiplier),
          })),
        }),
      });
      setSettings(result.settings);
      setSaved(true);
      await load();
    } catch (e) { setError(e.error || e.message); }
    finally { setBusy(false); }
  };

  const earnPreview = useMemo(() => settings ? exampleEarn(settings) : [], [settings]);
  const redeemValue = settings ? Number((100 / (Number(settings.pointsPerCurrency) || 10)).toFixed(2)) : 0;

  return <div className="retail-money-page">
    <header className="retail-money-heading">
      <div>
        <p className="retail-eyebrow">CUSTOMERS / REWARDS</p>
        <h1>Loyalty program</h1>
        <p>Points are rewards. Redeeming them lowers the sale before payment — they are not cash and not store credit.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Link className={ghostBtn} href="/admin/retail-customers">Customers</Link>
        <Link className={ghostBtn} href="/admin/retail-analytics?tab=loyalty">Loyalty analytics</Link>
        <button type="button" className="retail-money-primary" disabled={busy || !settings} onClick={save}>{busy ? 'Saving…' : 'Save program'}</button>
      </div>
    </header>

    {error && <p className="retail-money-error" role="alert">{error}</p>}
    {saved && <p className="mb-3 rounded-lg bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800" role="status">Loyalty program saved and audited.</p>}

    {!settings ? <p role="status">Loading program…</p> : <>
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Program', value: settings.enabled ? 'Live' : 'Paused', note: settings.enabled ? 'Customers earn and redeem at the till.' : 'Earn and redeem are both off.' },
          { label: 'Members with points', value: Number(stats?.members_with_points || 0).toLocaleString('en-NP'), note: `${pts(stats?.points_outstanding)} outstanding` },
          { label: 'Lifetime earned', value: pts(stats?.points_earned), note: `${pts(stats?.points_redeemed)} redeemed` },
          { label: 'Earn rate', value: `1 / ${money(settings.earnRateAmount)}`, note: `${Number(settings.pointsPerCurrency)} pts = ${money(1)} at redeem` },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <small className="text-xs font-semibold uppercase tracking-wide text-gray-500">{card.label}</small>
            <strong className="mt-1 block text-2xl text-gray-950">{card.value}</strong>
            <span className="mt-1 block text-xs text-gray-500">{card.note}</span>
          </div>
        ))}
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold text-gray-950">Earn & redeem</h2>
          <p className="mt-1 text-sm text-gray-500">These numbers drive every POS sale with a customer on the ticket.</p>
          <div className="mt-4 grid gap-4">
            <label className="grid gap-1 text-sm font-semibold text-gray-800">Earn 1 point per Rs
              <input className={field} type="number" min="0.01" step="0.01" value={settings.earnRateAmount} onChange={(e) => update('earnRateAmount', e.target.value)} />
              <small className="font-medium text-gray-500">Net spend after discounts, before tax.</small>
            </label>
            <label className="grid gap-1 text-sm font-semibold text-gray-800">Points needed for Rs 1 off
              <input className={field} type="number" min="0.01" step="0.01" value={settings.pointsPerCurrency} onChange={(e) => update('pointsPerCurrency', e.target.value)} />
              <small className="font-medium text-gray-500">Higher number = points are worth less.</small>
            </label>
            <label className="grid gap-1 text-sm font-semibold text-gray-800">Maximum % of a sale that points can cover
              <input className={field} type="number" min="1" max="100" step="1" value={settings.redeemMaxPercent} onChange={(e) => update('redeemMaxPercent', e.target.value)} />
              <small className="font-medium text-gray-500">Caps how much of one bill points can clear.</small>
            </label>
            <label className="flex items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <input className="mt-1 h-4 w-4" type="checkbox" checked={!!settings.enabled} onChange={(e) => update('enabled', e.target.checked)} />
              <span className="grid gap-1">
                <strong className="text-sm text-gray-900">{settings.enabled ? 'Program on' : 'Program paused'}</strong>
                <small className="font-medium text-gray-500">{settings.enabled ? 'Earn and redeem both run.' : 'Neither earn nor redeem runs while paused.'}</small>
              </span>
            </label>
          </div>
          <div className="mt-4 grid gap-2.5">
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
              <strong className="block">On a {money(1000)} sale</strong>
              Redeeming 100 pts takes off {money(redeemValue)}, up to {settings.redeemMaxPercent}% of the bill.
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
              <strong className="block">After that sale, STANDARD earns</strong>
              {earnPreview[0]?.points || 0} points before any tier boost.
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold text-gray-950">How it works at the till</h2>
          <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-gray-700">
            <li>Put the customer on the sale so their balance and tier are known.</li>
            <li>Optionally redeem points — they become a discount before cash, QR or store credit.</li>
            <li>After the sale posts, points are earned on the final net amount (after discounts and loyalty).</li>
            <li>A full void or return restores redeemed points and claws back points earned on that sale.</li>
          </ol>
          <p className="mt-4 rounded-xl border border-gray-200 bg-slate-50 px-3.5 py-3 text-sm text-gray-600">Store credit is separate money the shop owes. Loyalty is a reward — never a cash liability.</p>
        </section>
      </div>

      <section className="mt-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-gray-950">Tiers</h2>
        <p className="mt-1 text-sm text-gray-500">Lifetime completed retail spend unlocks the next tier. Higher tiers earn points faster.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {settings.tiers.map((tier, index) => (
            <article key={`${tier.name}-${index}`} className={`grid gap-2.5 rounded-2xl border border-gray-200 p-4 ${tier.name === 'GOLD' ? 'bg-amber-50/40' : tier.name === 'VIP' ? 'bg-rose-50/50' : 'bg-white'}`}>
              <div className="flex items-center justify-between gap-2">
                <input aria-label={`Tier ${index + 1} name`} className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-extrabold tracking-wide text-gray-900 uppercase" value={tier.name} onChange={(e) => updateTier(index, 'name', e.target.value.toUpperCase())} />
                <span className="shrink-0 rounded-full bg-gray-950 px-2 py-1 text-xs font-bold text-white">×{Number(tier.multiplier || 1).toFixed(2)}</span>
              </div>
              <label className="grid gap-1 text-xs font-semibold text-gray-500">Unlock after lifetime spend (Rs)
                <input className={field} type="number" min="0" step="1" value={tier.threshold} disabled={index === 0} onChange={(e) => updateTier(index, 'threshold', e.target.value)} />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-gray-500">Earn multiplier
                <input className={field} type="number" min="1" step="0.05" value={tier.multiplier} onChange={(e) => updateTier(index, 'multiplier', e.target.value)} />
              </label>
              <p className="m-0 text-sm text-gray-500">{money(1000)} net → <strong className="text-gray-900">{earnPreview[index]?.points || 0} pts</strong></p>
            </article>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={ghostBtn} disabled={settings.tiers.length >= 6} onClick={() => {
            const last = settings.tiers[settings.tiers.length - 1];
            update('tiers', [...settings.tiers, { name: `TIER_${settings.tiers.length + 1}`, threshold: Number(last.threshold) + 25000, multiplier: Number(last.multiplier) + 0.25 }]);
          }}>Add tier</button>
          <button type="button" className={ghostBtn} disabled={settings.tiers.length <= 2} onClick={() => update('tiers', settings.tiers.slice(0, -1))}>Remove last tier</button>
          <button type="button" className={ghostBtn} onClick={() => update('tiers', DEFAULT_TIERS.map((tier) => ({ ...tier })))}>Reset default tiers</button>
        </div>
      </section>

      {!!audit.length && <section className="mt-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-bold text-gray-950">Recent rule changes</h2>
        <div className="retail-money-table-wrap mt-3">
          <table className="retail-money-table">
            <thead><tr><th>When</th><th>By</th><th>Change</th></tr></thead>
            <tbody>{audit.map((row) => {
              let next = {};
              try { next = JSON.parse(row.new_value || '{}'); } catch { next = {}; }
              return <tr key={row.id}>
                <td>{row.changed_at ? new Date(row.changed_at).toLocaleString() : '—'}</td>
                <td>{row.actor_name || 'Staff'}</td>
                <td>Earn 1/{money(next.earnRateAmount)} · {next.pointsPerCurrency} pts/Rs · max {next.redeemMaxPercent}% · {next.enabled ? 'on' : 'paused'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </section>}
    </>}
  </div>;
}
