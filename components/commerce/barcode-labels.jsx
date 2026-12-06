'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Barcode as BarcodeIcon, Minus, Plus, Printer, Settings2, Tags, Trash2 } from 'lucide-react';
import { apiJson } from '@/lib/authed-fetch';
import { formatCurrency } from '@/lib/currency';
import { SHOP } from '@/lib/shop-info';
import { LABEL_ORIENTATIONS, barcodeLayout, labelDocument, printLabels, resolveLabelSettings } from '@/lib/print-labels';
import { Badge, EmptyHint, Notice, Page, PageHeader, Panel, SearchPicker, inputClass, primaryButton, secondaryButton, smallButton } from './catalog-ui';

const printable = (code) => !!code && /^[ -~]{1,128}$/.test(code);
// Bars 1 printer dot wide print unevenly and many scanners miss them.
const tooLong = (code, label) => barcodeLayout(code, label).dots < 2;

/** One sticker exactly as it is sent to the printer, drawn at 3×. Also used by Printer settings. */
export function LabelPreview({ sticker }) {
  const { pageW, pageH } = resolveLabelSettings(sticker.settings);
  const px = (value) => Math.round((value * 96) / 25.4);
  return (
    <div className="flex min-h-48 items-center justify-center overflow-auto rounded-xl bg-gray-100 p-4">
      <iframe title="Sticker preview" srcDoc={labelDocument(sticker)} sandbox="" style={{ width: px(pageW), height: px(pageH), zoom: 3 }} className="block bg-white shadow ring-1 ring-gray-300" />
    </div>
  );
}

export default function BarcodeLabels() {
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [stock, setStock] = useState({});
  const [error, setError] = useState('');
  // Sticker size, orientation and offsets are set in Printer settings › Barcode labels.
  const [settings, setSettings] = useState({});
  const [creating, setCreating] = useState(false);
  const label = resolveLabelSettings(settings);
  const shopName = settings.shop_name || SHOP.name;

  useEffect(() => {
    apiJson('/api/admin/settings').then((data) => setSettings(data.settings || {})).catch(() => { /* defaults still print */ });
  }, []);

  async function add(ids, stockById = {}) {
    try {
      const result = await apiJson(`/api/admin/commerce/labels?ids=${ids.join(',')}`);
      setRows((current) => [...current, ...result.rows.filter((row) => !current.some((old) => old.id === row.id))]);
      setCounts((current) => ({ ...current, ...Object.fromEntries(result.rows.map((row) => [row.id, current[row.id] || 1])) }));
      setStock((current) => ({ ...current, ...stockById }));
      setError('');
    } catch (e) { setError(e.error || e.message || 'Could not load these products.'); }
  }
  // Merchandising links here with ?ids=1,2,3 to print a selection.
  const loadedFromUrl = useRef(false);
  const addOnMount = useRef(add);
  useEffect(() => {
    if (loadedFromUrl.current) return;
    loadedFromUrl.current = true;
    const selected = new URLSearchParams(window.location.search).get('ids');
    if (selected) addOnMount.current(selected.split(',').map(Number).filter(Boolean));
  }, []);

  const ready = rows.filter((row) => printable(row.barcode));
  const missing = rows.filter((row) => !printable(row.barcode));
  const total = ready.reduce((sum, row) => sum + (Number(counts[row.id]) || 0), 0);
  const tooMany = total > 1000;
  const sheet = tooMany ? [] : ready.flatMap((row) => Array.from({ length: Math.max(0, Number(counts[row.id]) || 0) }, (_, index) => ({ ...row, key: `${row.id}-${index}` })));
  const setCount = (id, value) => setCounts((current) => ({ ...current, [id]: Math.max(0, Math.min(1000, Math.floor(Number(value) || 0))) }));

  return (
    <>
      <div className="print:hidden">
        <PageHeader icon={Tags} tone="bg-slate-100 text-slate-700" actions={<Link href="/admin/products" className={secondaryButton}>Back to Products</Link>} title="Barcode labels" description="Print price stickers with a scannable barcode. Pick products, choose how many stickers each, then print on your label paper." />
        <Page>
          <Notice onClose={() => setError('')}>{error}</Notice>
          <Panel title="1. Choose products" description="Search by name, SKU or barcode. Each size or colour (variant) is its own label.">
            <SearchPicker placeholder="Search products to add…" onPick={(row) => add([row.id], { [row.id]: Number(row.available_stock || 0) })} />
          </Panel>

          <Panel title="2. How many stickers" description="Usually one per item on the shelf. “Match stock” sets the count to what you have in stock."
            actions={ready.length > 0 && <>
              <button type="button" className={smallButton} onClick={() => ready.forEach((row) => setCount(row.id, 1))}>All to 1</button>
              <button type="button" className={smallButton} onClick={() => ready.forEach((row) => stock[row.id] != null && setCount(row.id, stock[row.id]))}>Match stock</button>
              <button type="button" className={smallButton} onClick={() => { setRows([]); setCounts({}); }}>Clear list</button>
            </>}>
            {rows.length === 0 ? (
              <EmptyHint icon={BarcodeIcon} title="No products yet">Use the search above, or tick products on the Products page and press “Print labels”.</EmptyHint>
            ) : (
              <ul className="divide-y divide-gray-100">
                {rows.map((row) => {
                  const ok = printable(row.barcode);
                  return (
                    <li key={row.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-gray-900">{row.name}{row.variant_name && row.variant_name !== 'Standard' ? ` · ${row.variant_name}` : ''}</p>
                        <p className="text-xs text-gray-500">{row.sku || 'No SKU'} · {formatCurrency(row.price)}{stock[row.id] != null ? ` · ${stock[row.id]} in stock` : ''}</p>
                      </div>
                      {!ok ? <Badge tone="amber">No barcode — cannot print</Badge> : tooLong(row.barcode, label) ? <Badge tone="amber">Barcode {row.barcode} — too long for a {label.w} mm sticker, may not scan</Badge> : <Badge tone="green">Barcode {row.barcode}</Badge>}
                      {ok && (
                        <div className="flex items-center gap-1">
                          <button type="button" aria-label={`Fewer labels for ${row.name}`} onClick={() => setCount(row.id, (counts[row.id] || 0) - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"><Minus className="h-3.5 w-3.5" aria-hidden /></button>
                          <input aria-label={`Label count for ${row.name}`} type="number" min="0" max="1000" value={counts[row.id] ?? 0} onChange={(e) => setCount(row.id, e.target.value)} className={`${inputClass} h-8 w-16 text-center`} />
                          <button type="button" aria-label={`More labels for ${row.name}`} onClick={() => setCount(row.id, (counts[row.id] || 0) + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"><Plus className="h-3.5 w-3.5" aria-hidden /></button>
                        </div>
                      )}
                      <button type="button" aria-label={`Remove ${row.name}`} onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))} className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" aria-hidden /></button>
                    </li>
                  );
                })}
              </ul>
            )}
            {missing.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{missing.length === 1 ? '1 product has' : `${missing.length} products have`} no barcode yet.</span>
                <button type="button" className={primaryButton} disabled={creating} onClick={async () => {
                  setCreating(true); setError('');
                  try {
                    const ids = missing.map((row) => row.id);
                    await apiJson('/api/admin/commerce/labels', { method: 'POST', body: JSON.stringify({ action: 'assign_missing', ids }) });
                    const fresh = await apiJson(`/api/admin/commerce/labels?ids=${ids.join(',')}`);
                    setRows((current) => current.map((row) => fresh.rows.find((r) => r.id === row.id) || row));
                  } catch (e) { setError(e.error || 'Could not create barcodes.'); } finally { setCreating(false); }
                }}><BarcodeIcon className="h-4 w-4" aria-hidden />{creating ? 'Creating…' : 'Create barcodes for them'}</button>
              </div>
            )}
          </Panel>

          <Panel title="3. Print" description="In the print dialog: same paper size as the sticker, Margins None, Scale 100% (not “Fit”), headers and footers off."
            actions={<Link href="/admin/printer?tab=labels" className={smallButton}><Settings2 className="h-3.5 w-3.5" aria-hidden />Sticker settings</Link>}>
            <div className="grid gap-6 lg:grid-cols-[1fr_auto]">
              <div className="space-y-4">
                <p className="rounded-xl bg-gray-50 p-3 text-sm text-gray-700">
                  Sticker <span className="font-semibold">{label.w} × {label.h} mm</span>{label.cols > 1 ? `, ${label.cols} across (paper ${label.rowW} × ${label.h} mm)` : ''} ·{LABEL_ORIENTATIONS.find(([id]) => id === label.orientation)[1].split(' — ')[0]}
                  {(label.dx || label.dy) ? ` · shifted ${label.dx} mm right, ${label.dy} mm down` : ''}. Sideways, cut off or wrong size? Change it in <Link href="/admin/printer?tab=labels" className="font-semibold underline">Sticker settings</Link>.
                </p>
                {tooMany && <Notice>Print at most 1,000 labels at a time. Lower some counts.</Notice>}
                <div className="grid gap-2 sm:grid-cols-[auto_1fr]">
                  <button type="button" className={secondaryButton} disabled={!ready[0]} onClick={() => printLabels({ rows: [ready[0]], settings, shopName })}>
                    <Printer className="h-4 w-4" aria-hidden /> Test print 1
                  </button>
                  <button type="button" className={`${primaryButton} py-3 text-base`} disabled={!sheet.length} onClick={() => printLabels({ rows: sheet, settings, shopName })}>
                    <Printer className="h-5 w-5" aria-hidden /> Print {sheet.length} label{sheet.length === 1 ? '' : 's'}
                  </button>
                </div>
                <p className="text-xs text-gray-500">13-digit codes print as EAN-13 (what every till scanner reads); other codes as CODE128. Bars are sized for a {label.dpi} dpi printer — set yours in Sticker settings. 13-digit codes starting with 2 (and older INT- codes) are this shop’s own, not a maker’s barcode.</p>
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Preview (page sent to printer)</p>
                {ready[0] ? <LabelPreview sticker={{ rows: [ready[0]], settings, shopName }} /> : <p className="flex min-h-48 items-center justify-center rounded-xl bg-gray-100 p-4 text-sm text-gray-400">Add a product with a barcode</p>}
              </div>
            </div>
          </Panel>
        </Page>
      </div>
    </>
  );
}
