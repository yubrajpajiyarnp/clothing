'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import AdminLayout from '@/components/admin/admin-layout';
import {
  Save, Store, Receipt, CreditCard, QrCode, Upload, Loader2, Shield, Percent,
  ExternalLink, KeyRound, Plus, Trash2, Eye,
} from 'lucide-react';
import { PRIMARY_ROUTE } from '@/lib/deployment';
import { useCalendarSystem } from '@/lib/calendar-context.jsx';
import { isEmvQr, readQrImage } from '@/lib/payment-qr';

// Everything here maps to a system_settings key the app actually reads.
const TABS = [
  { id: 'business', label: 'Business', icon: Store },
  { id: 'billing', label: 'Billing & Tax', icon: Percent },
  { id: 'cashier', label: 'Cashier cash controls', icon: Eye, adminOnly: true },
  { id: 'receipt', label: 'Receipt', icon: Receipt },
  { id: 'payments', label: 'Payments & QR', icon: CreditCard },
  { id: 'shortcuts', label: 'More config', icon: ExternalLink },
  { id: 'account', label: 'Account', icon: Shield },
];

const SHORTCUTS = [
  { href: '/admin/categories', label: 'Product categories' },
  { href: '/admin/inventory-categories', label: 'Inventory categories' },
  { href: '/admin/unit-conversion', label: 'Units & conversions' },
  { href: '/admin/chart-of-accounts', label: 'Chart of accounts' },
  { href: '/admin/bank', label: 'Bank accounts' },
  { href: '/admin/cash-drawer', label: 'Cash drawers' },
  { href: '/admin/employees', label: 'Employees & payroll' },
  { href: '/admin/expense-categories', label: 'Expense categories' },
];

export default function SettingsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const panelPrefix = pathname?.startsWith('/cashier') ? '/cashier' : '/admin';
  const { setCalendarSystem } = useCalendarSystem();
  const [forcePin, setForcePin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('business');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [currentUser, setCurrentUser] = useState(null);
  const [showCredentials, setShowCredentials] = useState(false);
  const [pw, setPw] = useState({ username: '', currentPassword: '', newPassword: '', confirmPassword: '' });

  const [s, setS] = useState({
    shop_name: '', legal_name: '', owner_name: '', shop_phone: '', shop_email: '',
    calendar_system: 'BS',
    website: '', vat_number: '', pan_number: '', registration_number: '', shop_address: '',
    vat_percentage: 13,
    cashier_expected_cash_schedule_enabled: true, cashier_expected_cash_reveal_time: '20:30',
    cashier_cash_count_schedule_enabled: false, cashier_cash_count_time: '14:00',
    sale_void_window_minutes: 30,
    return_pin_above: 1000,
    cashier_discount_limit_percent: 10,
    bank_qr_image: '', esewa_qr_image: '', payment_qr_payload: '',
  });
  const set = (patch) => setS((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    const u = JSON.parse(localStorage.getItem('pos_user') || '{}');
    setCurrentUser(u);
    const forced = typeof window !== 'undefined'
      && (new URLSearchParams(window.location.search).get('changePin') === '1' || !!u.must_change_password);
    setForcePin(forced);
    if (forced) {
      setTab('account');
      setShowCredentials(true);
      setPw((p) => ({ ...p, username: u.username || 'admin' }));
      setMessage({ type: 'error', text: 'Please change the default admin PIN before using the system.' });
    }
    (async () => {
      try {
        const token = localStorage.getItem('pos_token');
        const res = await fetch('/api/admin/settings', { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          const d = (await res.json()).settings || {};
          set({
            shop_name: d.shop_name || '', legal_name: d.legal_name || '', owner_name: d.owner_name || '',
            shop_phone: d.shop_phone || '', shop_email: d.shop_email || '', website: d.website || '',
            vat_number: d.vat_number || '', pan_number: d.pan_number || '', registration_number: d.registration_number || '',
            shop_address: d.shop_address || '',
            calendar_system: String(d.calendar_system || 'BS').toUpperCase() === 'AD' ? 'AD' : 'BS',
            vat_percentage: Number(d.vat_percentage ?? 13),
            cashier_expected_cash_schedule_enabled: String(d.cashier_expected_cash_schedule_enabled ?? 'true') !== 'false',
            cashier_expected_cash_reveal_time: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(d.cashier_expected_cash_reveal_time || '')) ? d.cashier_expected_cash_reveal_time : '20:30',
            cashier_cash_count_schedule_enabled: String(d.cashier_cash_count_schedule_enabled ?? 'false') === 'true',
            cashier_cash_count_time: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(d.cashier_cash_count_time || '')) ? d.cashier_cash_count_time : '14:00',
            sale_void_window_minutes: d.sale_void_window_minutes === undefined || d.sale_void_window_minutes === '' ? 30 : Number(d.sale_void_window_minutes),
            return_pin_above: d.return_pin_above === undefined || d.return_pin_above === '' ? 1000 : Number(d.return_pin_above),
            cashier_discount_limit_percent: d.cashier_discount_limit_percent === undefined || d.cashier_discount_limit_percent === '' ? 10 : Number(d.cashier_discount_limit_percent),
            bank_qr_image: d.bank_qr_image || '', esewa_qr_image: d.esewa_qr_image || '', payment_qr_payload: d.payment_qr_payload || '',
          });
        }
      } catch { setMessage({ type: 'error', text: 'Failed to load settings' }); }
      finally { setLoading(false); }
    })();
  }, []);

  const uploadQR = (e, which) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) { setMessage({ type: 'error', text: 'Please choose an image.' }); return; }
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const image = ev.target.result;
      const text = await readQrImage(image);
      set({ [which === 'bank' ? 'bank_qr_image' : 'esewa_qr_image']: image, payment_qr_payload: isEmvQr(text) ? text : '' });
    };
    e.target.value = '';
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      const token = localStorage.getItem('pos_token');
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ...s,
          ...(currentUser?.role === 'admin' ? {
            cashier_expected_cash_schedule_enabled: s.cashier_expected_cash_schedule_enabled ? 'true' : 'false',
            cashier_expected_cash_reveal_time: s.cashier_expected_cash_reveal_time,
            cashier_cash_count_schedule_enabled: s.cashier_cash_count_schedule_enabled ? 'true' : 'false',
            cashier_cash_count_time: s.cashier_cash_count_time,
            sale_void_window_minutes: String(Math.min(1440, Math.max(0, Math.floor(Number(s.sale_void_window_minutes) || 0)))),
            return_pin_above: String(Math.max(0, Math.floor(Number(s.return_pin_above) || 0))),
            cashier_discount_limit_percent: String(Math.min(100, Math.max(0, Math.floor(Number(s.cashier_discount_limit_percent) || 0)))),
          } : {
            sale_void_window_minutes: undefined,
            return_pin_above: undefined,
            cashier_discount_limit_percent: undefined,
            cashier_expected_cash_schedule_enabled: undefined,
            cashier_expected_cash_reveal_time: undefined,
            cashier_cash_count_schedule_enabled: undefined,
            cashier_cash_count_time: undefined,
          }),
          vat_percentage: Number(s.vat_percentage) || 0,
        }),
      });
      if (res.ok) { setCalendarSystem(s.calendar_system); setMessage({ type: 'success', text: 'Settings saved.' }); setTimeout(() => setMessage({ type: '', text: '' }), 2500); }
      else { const d = await res.json().catch(() => ({})); setMessage({ type: 'error', text: d.error || 'Failed to save.' }); }
    } catch { setMessage({ type: 'error', text: 'Connection error.' }); }
    finally { setSaving(false); }
  };

  const changeCredentials = async (e) => {
    e.preventDefault();
    if ((pw.username || '').trim().length < 3) { setMessage({ type: 'error', text: 'Username must be at least 3 characters.' }); return; }
    if ((pw.newPassword || pw.confirmPassword) && pw.newPassword !== pw.confirmPassword) { setMessage({ type: 'error', text: 'Passwords do not match.' }); return; }
    setSaving(true);
    try {
      const token = localStorage.getItem('pos_token');
      const res = await fetch('/api/auth/change-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ currentUsername: currentUser?.username, newUsername: pw.username, currentPassword: pw.currentPassword, newPassword: pw.newPassword || null }),
      });
      const d = await res.json();
      if (res.ok) {
        setMessage({ type: 'success', text: d.message || 'Credentials updated.' });
        const u = { ...(currentUser || {}), ...(d.user || {}), username: pw.username, must_change_password: false };
        localStorage.setItem('pos_user', JSON.stringify(u)); setCurrentUser(u);
        setPw({ username: pw.username, currentPassword: '', newPassword: '', confirmPassword: '' }); setShowCredentials(false);
        if (forcePin) router.replace(PRIMARY_ROUTE);
      } else setMessage({ type: 'error', text: d.error || 'Failed to update credentials.' });
    } catch { setMessage({ type: 'error', text: 'Connection error.' }); }
    finally { setSaving(false); }
  };

  if (loading) return <AdminLayout><div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-gray-500" /></div></AdminLayout>;

  return (
    <AdminLayout>
      {message.text && (
        <div className="fixed right-4 top-16 z-[60]">
          <div className={`rounded-lg px-5 py-3 text-sm font-semibold text-white shadow-xl ${message.type === 'success' ? 'bg-emerald-600' : 'bg-rose-600'}`}>{message.text}</div>
        </div>
      )}

      <header className="border-b border-gray-200 bg-white px-4 py-5 sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Configuration Center</h1>
        <p className="mt-1 text-sm text-gray-500">Every setting here changes real behaviour. Structural config (accounts, staff, categories) lives in its own module.</p>
      </header>

      <div className="bg-gray-50 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 lg:flex-row">
          <nav className="flex gap-1 overflow-x-auto lg:w-56 lg:flex-col">
            {TABS.filter((t) => !t.adminOnly || currentUser?.role === 'admin').map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium ${tab === t.id ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`}>
                <t.icon className="h-4 w-4" /> {t.label}
              </button>
            ))}
          </nav>

          <div className="min-w-0 flex-1 space-y-5">
            {tab === 'business' && (
              <Panel title="Business information" hint="Prints on receipts and shows on the public storefront.">
                <Grid>
                  <Field label="Business name"><input value={s.shop_name} onChange={(e) => set({ shop_name: e.target.value })} className={INPUT} /></Field>
                  <Field label="Legal / registered name"><input value={s.legal_name} onChange={(e) => set({ legal_name: e.target.value })} className={INPUT} /></Field>
                  <Field label="Owner"><input value={s.owner_name} onChange={(e) => set({ owner_name: e.target.value })} className={INPUT} /></Field>
                  <Field label="Phone"><input value={s.shop_phone} onChange={(e) => set({ shop_phone: e.target.value })} className={INPUT} /></Field>
                  <Field label="Email"><input value={s.shop_email} onChange={(e) => set({ shop_email: e.target.value })} className={INPUT} /></Field>
                  <Field label="Website"><input value={s.website} onChange={(e) => set({ website: e.target.value })} className={INPUT} placeholder="prints on receipt" /></Field>
                  <Field label="VAT number"><input value={s.vat_number} onChange={(e) => set({ vat_number: e.target.value })} className={INPUT} /></Field>
                  <Field label="PAN number"><input value={s.pan_number} onChange={(e) => set({ pan_number: e.target.value })} className={INPUT} /></Field>
                  <Field label="Registration number"><input value={s.registration_number} onChange={(e) => set({ registration_number: e.target.value })} className={INPUT} /></Field>
                </Grid>
                <Field label="Address"><textarea rows={2} value={s.shop_address} onChange={(e) => set({ shop_address: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" /></Field>
                <Field label="Calendar system">
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ['BS', 'BS (recommended)', '2083-05-17 BS'],
                      ['AD', 'AD', '02/09/2026'],
                    ].map(([value, label, example]) => (
                      <button key={value} type="button" onClick={() => set({ calendar_system: value })} className={`rounded-xl border p-3 text-left transition-colors ${s.calendar_system === value ? 'border-gray-950 bg-gray-950 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'}`}>
                        <span className="block text-sm font-semibold">{label}</span>
                        <span className={`mt-1 block font-mono text-xs ${s.calendar_system === value ? 'text-gray-300' : 'text-gray-400'}`}>{example}</span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">Display and date-entry preference only. The database and APIs always keep AD dates as YYYY-MM-DD.</p>
                </Field>
              </Panel>
            )}

            {tab === 'billing' && (
              <Panel title="Billing & tax" hint="Applied to every sale total as exclusive tax.">
                <Grid>
                  <Field label="VAT rate (%)"><input type="number" step="any" value={s.vat_percentage} onChange={(e) => set({ vat_percentage: e.target.value })} className={INPUT} /></Field>
                </Grid>
                <Field label="Quick void window (minutes)">
                  <input type="number" min="0" max="1440" step="1" disabled={currentUser?.role !== 'admin'} value={s.sale_void_window_minutes} onChange={(e) => set({ sale_void_window_minutes: e.target.value })} className={INPUT} />
                  <p className="mt-2 text-xs text-gray-500">How long after checkout a sale can be voided in one step with a manager or owner PIN. Set 0 to switch quick void off; Return always stays available.{currentUser?.role !== 'admin' ? ' Only the owner can change this.' : ''}</p>
                </Field>
                <Grid>
                  <Field label="Refunds above this need a manager PIN (Rs)">
                    <input type="number" min="0" step="1" disabled={currentUser?.role !== 'admin'} value={s.return_pin_above} onChange={(e) => set({ return_pin_above: e.target.value })} className={INPUT} />
                    <p className="mt-2 text-xs text-gray-500">Cashier returns and exchanges that pay out more than this need a manager or owner PIN. Items that do not go back on the shelf always need one. Set 0 to need a PIN on every return.</p>
                  </Field>
                  <Field label="Cashier discount limit (%)">
                    <input type="number" min="0" max="100" step="1" disabled={currentUser?.role !== 'admin'} value={s.cashier_discount_limit_percent} onChange={(e) => set({ cashier_discount_limit_percent: e.target.value })} className={INPUT} />
                    <p className="mt-2 text-xs text-gray-500">A cashier can give up to this share of the bill off by hand. More needs a manager or owner PIN at checkout. Offers and loyalty points do not count.</p>
                  </Field>
                </Grid>
                <p className="text-xs text-gray-400">Cash drawers and the single Online bank balance are managed from their accounting modules.</p>
              </Panel>
            )}

            {tab === 'cashier' && currentUser?.role === 'admin' && (
              <Panel title="Expected cash visibility" hint="This is the original closing-time control. It remains independent from the midday security count below.">
                <label className="flex items-start justify-between gap-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
                  <span><span className="block text-sm font-semibold text-gray-900">Schedule expected-cash reveal</span><span className="mt-1 block text-sm leading-5 text-gray-500">When enabled, expected cash stays hidden from cashiers until the selected closing time. Turning this off makes expected cash available all day.</span></span>
                  <input type="checkbox" checked={s.cashier_expected_cash_schedule_enabled} onChange={(e) => set({ cashier_expected_cash_schedule_enabled: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-gray-950" />
                </label>
                <div className={`mt-4 transition-opacity ${s.cashier_expected_cash_schedule_enabled ? '' : 'opacity-50'}`}>
                  <Field label="Expected cash reveal time (Nepal time)">
                    <input type="time" step="60" disabled={!s.cashier_expected_cash_schedule_enabled} value={s.cashier_expected_cash_reveal_time} onChange={(e) => set({ cashier_expected_cash_reveal_time: e.target.value })} className={INPUT} />
                  </Field>
                </div>

                <div className="my-5 border-t border-gray-200" />

                <div>
                  <h3 className="text-sm font-bold text-gray-950">Midday security cash count</h3>
                  <p className="mt-1 text-xs leading-5 text-gray-500">A separate blind count that can run at any time during the day. It does not change the expected-cash reveal schedule above.</p>
                </div>
                <label className="flex items-start justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <span><span className="block text-sm font-semibold text-gray-900">Require a daily security count</span><span className="mt-1 block text-sm leading-5 text-gray-600">At this time, other cashier areas pause until the denomination count is submitted. Dashboard and POS remain available for emergencies.</span></span>
                  <input type="checkbox" checked={s.cashier_cash_count_schedule_enabled} onChange={(e) => set({ cashier_cash_count_schedule_enabled: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-emerald-700" />
                </label>
                <div className={`transition-opacity ${s.cashier_cash_count_schedule_enabled ? '' : 'opacity-50'}`}>
                  <Field label="Security cash count time (Nepal time)">
                    <input type="time" step="60" disabled={!s.cashier_cash_count_schedule_enabled} value={s.cashier_cash_count_time} onChange={(e) => set({ cashier_cash_count_time: e.target.value })} className={INPUT} />
                  </Field>
                  <p className="mt-2 text-xs text-gray-500">The cashier never sees expected cash on this form. Administrators see expected, counted, variance, denominations, and the complete calculation under Scheduled Cash Counts.</p>
                </div>
              </Panel>
            )}

            {tab === 'receipt' && (
              <Panel title="Receipt" hint="Paper size, receipt wording, columns, footer and which details print are all set on the Printer page, with a live preview.">
                <div className="flex flex-wrap gap-2">
                  <Shortcut href={`${panelPrefix}/printer`} label="Open Printer settings" />
                </div>
                <p className="text-xs text-gray-400">The business name, address, phone, VAT and PAN on the Business tab print at the top of every receipt.</p>
              </Panel>
            )}

            {tab === 'payments' && (
              <Panel title="Online payment code" hint="One optional payment code shown to customers when they choose Online.">
                <div className="grid grid-cols-1 gap-4">
                  <QrUpload label="Online payment code" value={s.bank_qr_image || s.esewa_qr_image} onUpload={(e) => uploadQR(e, 'bank')} onClear={() => set({ bank_qr_image: '', esewa_qr_image: '', payment_qr_payload: '' })} />
                  {(s.bank_qr_image || s.esewa_qr_image) && (
                    <p className={`rounded-lg p-3 text-sm ${s.payment_qr_payload ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                      {s.payment_qr_payload
                        ? 'Merchant QR detected. At billing it is redrawn with the bill amount filled in.'
                        : "This code can't carry an amount (personal wallet QR, or the image couldn't be read). Customers will type the amount. For automatic amounts, upload the merchant QR from your Fonepay / bank merchant app as a clear, straight image."}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Shortcut href={`${panelPrefix}/bank`} label="Online balance" />
                  <Shortcut href={`${panelPrefix}/cash-drawer`} label="Cash drawers" />
                </div>
              </Panel>
            )}

            {tab === 'shortcuts' && (
              <Panel title="More configuration" hint="These have dedicated screens — settings here would only duplicate them.">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SHORTCUTS.map((sc) => <Shortcut key={sc.href} href={sc.href.replace('/admin', panelPrefix)} label={sc.label} block />)}
                </div>
              </Panel>
            )}

            {tab === 'account' && (
              <Panel title="Your account" hint="Change your own username / password.">
                <div className="flex items-center justify-between rounded-lg border border-gray-200 p-4">
                  <div><p className="text-sm font-medium text-gray-900">{currentUser?.full_name || currentUser?.username}</p><p className="text-xs text-gray-500 capitalize">{currentUser?.role}</p></div>
                  <button onClick={() => { setPw((p) => ({ ...p, username: currentUser?.username || '' })); setShowCredentials(true); }} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"><KeyRound className="h-4 w-4" /> Change credentials</button>
                </div>
                <p className="text-xs text-gray-400">Staff accounts, roles and PINs are managed in Employees.</p>
              </Panel>
            )}

            {tab !== 'shortcuts' && tab !== 'account' && (
              <div className="sticky bottom-4 flex justify-end">
                <button disabled={saving} onClick={save} className="inline-flex items-center gap-2 rounded-xl bg-gray-900 px-6 py-3 text-sm font-semibold text-white shadow-lg hover:bg-gray-800 disabled:opacity-50">
                  <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save settings'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showCredentials && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={changeCredentials} className="w-full max-w-md rounded-2xl bg-white p-6 sm:p-8">
            <h3 className="mb-2 text-lg font-bold text-gray-900">{forcePin ? 'Set a new admin PIN' : 'Change credentials'}</h3>
            {forcePin && (
              <p className="mb-4 text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                Default seed PIN must be changed before going live.
              </p>
            )}
            <div className="space-y-3">
              <Field label="Username"><input value={pw.username} onChange={(e) => setPw({ ...pw, username: e.target.value })} className={INPUT} /></Field>
              <Field label="Current password"><input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} className={INPUT} required /></Field>
              <Field label={forcePin ? 'New PIN (required)' : 'New password (optional)'}><input type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} className={INPUT} required={forcePin} /></Field>
              <Field label="Confirm new password"><input type="password" value={pw.confirmPassword} onChange={(e) => setPw({ ...pw, confirmPassword: e.target.value })} className={INPUT} required={forcePin} /></Field>
            </div>
            <div className="mt-6 flex gap-3">
              <button type="submit" disabled={saving} className="flex-1 rounded-lg bg-gray-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">Save</button>
              {!forcePin && (
                <button type="button" onClick={() => setShowCredentials(false)} className="flex-1 rounded-lg bg-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-300">Cancel</button>
              )}
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}

const INPUT = 'h-11 w-full rounded-lg border border-gray-300 px-3 text-sm text-gray-900';
function Panel({ title, hint, children }) {
  return <section className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6"><h2 className="text-base font-semibold text-gray-900">{title}</h2>{hint && <p className="mb-4 mt-0.5 text-xs text-gray-500">{hint}</p>}<div className="space-y-4">{children}</div></section>;
}
function Grid({ children }) { return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>; }
function Field({ label, children }) { return <label className="block"><span className="mb-1 block text-sm font-medium text-gray-700">{label}</span>{children}</label>; }
function Shortcut({ href, label, block }) {
  return <Link href={href} className={`inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 ${block ? 'justify-between' : ''}`}>{label}<ExternalLink className="h-4 w-4 text-gray-400" /></Link>;
}
function QrUpload({ label, value, onUpload, onClear }) {
  return (
    <div className="rounded-xl border border-gray-200 p-4">
      <p className="mb-2 text-sm font-medium text-gray-700">{label}</p>
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt={label} className="mx-auto h-32 w-32 rounded object-contain" />
      ) : (
        <div className="mx-auto flex h-32 w-32 items-center justify-center rounded bg-gray-100 text-gray-300"><QrCode className="h-8 w-8" /></div>
      )}
      <div className="mt-3 flex gap-2">
        <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50">
          <Upload className="h-3.5 w-3.5" /> Upload<input type="file" accept="image/*" className="hidden" onChange={onUpload} />
        </label>
        {value && <button type="button" onClick={onClear} className="rounded-lg px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50">Remove</button>}
      </div>
    </div>
  );
}
