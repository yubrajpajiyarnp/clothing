/**
 * Barcode sticker printing. Labels print from their own document (the shared
 * print frame), never from the admin page, so app layout and print CSS cannot
 * shift or add pages. One sticker = one printed page, sized to the sticker.
 * Settings (label_* keys) live with the other printer settings.
 *
 * Orientation is the usual trouble with label printers: a page wider than tall
 * makes the browser send "landscape", and many label drivers then rotate it a
 * second time. `label_orientation` lets the shop pick what their driver wants.
 *
 * Rolls with several stickers across (`label_columns`) print one row per page,
 * so the page matches the paper size the label driver is set to.
 */
import JsBarcode from 'jsbarcode';
import { formatCurrency } from './currency.js';
import { PRINTER_DEFAULTS, settingEnabled } from './printer-settings.js';
import { printDocument } from './print-receipt.js';
import { ean13CheckDigit } from './shop-barcode.js';

export const LABEL_ORIENTATIONS = [
  ['normal', 'Normal — sticker as it comes out'],
  ['rotate', 'Rotate 90° — if the print comes out sideways'],
  ['printer', 'Use printer paper size — if it shrinks or splits'],
];

export const LABEL_DPIS = [
  ['203', '203 dpi — most label printers (8 dots/mm)'],
  ['300', '300 dpi (12 dots/mm)'],
  ['600', '600 dpi (24 dots/mm)'],
];

export const SAMPLE_LABEL = { name: 'Cotton T-shirt', variant_name: 'Red / M', barcode: '2000000000015', sku: 'TS-RED-M', price: 450, mrp: 550 };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mm = (value, fallback, min, max) => {
  const n = Number(value);
  return value !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function resolveLabelSettings(settings = {}) {
  const s = { ...PRINTER_DEFAULTS, ...(settings || {}) };
  const orientation = LABEL_ORIENTATIONS.some(([id]) => id === s.label_orientation) ? s.label_orientation : 'normal';
  const c = {
    w: mm(s.label_width_mm, 30, 15, 120),
    h: mm(s.label_height_mm, 20, 10, 120),
    orientation,
    dpi: LABEL_DPIS.some(([id]) => id === String(s.label_printer_dpi)) ? Number(s.label_printer_dpi) : 203,
    dx: mm(s.label_offset_x_mm, 0, -10, 10),
    dy: mm(s.label_offset_y_mm, 0, -10, 10),
    // Rolls with 2 or 3 stickers side by side print a whole row as one page.
    cols: Math.round(mm(s.label_columns, 1, 1, 6)),
    gap: mm(s.label_column_gap_mm, 2, 0, 10),
    shop: settingEnabled(s.label_show_shop),
    sku: settingEnabled(s.label_show_sku),
    mrp: settingEnabled(s.label_show_mrp),
  };
  const rowW = +(c.cols * c.w + (c.cols - 1) * c.gap).toFixed(2);
  const rotate = orientation === 'rotate';
  return { ...c, rowW, small: c.h < 30, pageW: rotate ? c.h : rowW, pageH: rotate ? rowW : c.h };
}

// Blank margin scanners need before and after the bars, in bar modules.
const QUIET = { EAN13: [11, 7], UPC: [9, 9], EAN8: [7, 7], CODE128: [10, 10] };

/** Retail numbers with a valid check digit print as EAN/UPC (fewer, wider bars); anything else as CODE128. */
export function barcodeFormat(code) {
  const s = String(code ?? '');
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(s) || ean13CheckDigit(s.slice(0, -1).padStart(12, '0')) !== s.at(-1)) return 'CODE128';
  return { 8: 'EAN8', 12: 'UPC', 13: 'EAN13' }[s.length];
}

/**
 * A label printer prints whole dots only. A bar 1.7 dots wide comes out 1 or
 * 2 dots depending on where it lands, which breaks the bar widths scanners
 * read, so it scans one time and not the next. Every bar here is a whole number
 * of printer dots, and the quiet zones fit inside the sticker (0.5 mm from each
 * edge for feed drift). `dots` < 2 means the code is too long for the sticker.
 */
export function barcodeLayout(value, c) {
  const format = barcodeFormat(value);
  const encoded = {};
  JsBarcode(encoded, String(value), { format, flat: true });
  const bars = encoded.encodings.map((part) => part.data).join('');
  const [left, right] = QUIET[format];
  const total = left + bars.length + right;
  const dot = 25.4 / c.dpi;
  const dots = Math.max(1, Math.floor((c.w - 1) / (total * dot)));
  return { format, bars, left, total, dots, module: dots * dot };
}

/** SVG bars only (digits are HTML text below). Width is exact mm; height stretches to fit the sticker. */
export function barcodeSvg(value, c) {
  const { bars, left, total, module } = barcodeLayout(value, c);
  const rects = [...bars.matchAll(/1+/g)].map((run) => `<rect x="${left + run.index}" width="${run[0].length}" height="1"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 1" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${+(total * module).toFixed(4)}mm">${rects}</svg>`;
}

function labelBody(row, c, shopName, svg) {
  const variant = row.variant_name && row.variant_name !== 'Standard' ? row.variant_name : '';
  const mrp = c.mrp && row.mrp != null && Number(row.mrp) > Number(row.price) ? formatCurrency(row.mrp) : '';
  const price = `<div class="price">${esc(formatCurrency(row.price))}${mrp ? ` <s>${c.small ? '' : 'MRP '}${esc(mrp)}</s>` : ''}</div>`;
  const name = `<div class="name">${esc(row.name)}${variant ? ` · ${esc(variant)}` : ''}</div>`;
  const code = `<div class="code">${svg(row.barcode, c)}</div><div class="digits">${esc(row.barcode)}</div>`;
  if (c.small) return name + code + price;
  return `${c.shop && shopName ? `<div class="shop">${esc(shopName)}</div>` : ''}${name}${code}${c.sku && row.sku ? `<div class="sku">${esc(row.sku)}</div>` : ''}${price}`;
}

/**
 * Full printable document. `rows` are already expanded (one entry per sticker).
 * @param {{ rows: object[], settings?: object, shopName?: string, svg?: Function }} opts
 */
export function labelDocument({ rows = [], settings = {}, shopName = '', svg = barcodeSvg } = {}) {
  const c = resolveLabelSettings(settings);
  const size = c.orientation === 'printer' ? '' : `size: ${c.pageW}mm ${c.pageH}mm;`;
  // Turn the row 90° clockwise about the top-left, then slide back onto the page.
  const turn = c.orientation === 'rotate' ? `transform-origin: 0 0; transform: translateX(${c.h}mm) rotate(90deg);` : '';
  const pages = [];
  for (let i = 0; i < rows.length; i += c.cols) pages.push(rows.slice(i, i + c.cols));
  const labels = pages.map((stickers) => `<div class="page"><div class="row">${stickers.map((row, i) =>
    `<div class="label" style="left:${+(i * (c.w + c.gap)).toFixed(2)}mm">${labelBody(row, c, shopName, svg)}</div>`).join('')}</div></div>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Labels</title><style>
    @page { ${size} margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { width: ${c.pageW}mm; height: ${c.pageH}mm; overflow: hidden; position: relative; }
    .page + .page { break-before: page; }
    .row { position: absolute; left: ${c.dx}mm; top: ${c.dy}mm; width: ${c.rowW}mm; height: ${c.h}mm; ${turn} }
    .label { position: absolute; top: 0; width: ${c.w}mm; height: ${c.h}mm;
      padding: ${c.small ? '1mm' : '1.5mm'} 0; overflow: hidden; text-align: center; line-height: 1.1;
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${c.small ? '0.3mm' : '0.6mm'}; }
    .label > div { width: 100%; padding: 0 ${c.small ? 1.5 : 2}mm; }
    .name { font-weight: 700; font-size: ${c.small ? 7.5 : 10}px; ${c.small ? 'white-space: nowrap; text-overflow: ellipsis;' : 'display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;'} overflow: hidden; }
    .shop { font-size: 8px; text-transform: uppercase; letter-spacing: .3px; }
    .sku { font-size: 8px; }
    .price { font-weight: 800; font-size: ${c.small ? 10 : 13}px; }
    .price s { font-weight: 400; font-size: ${c.small ? 7 : 9}px; }
    /* Bars take the height left over (capped), never squeezed sideways; the svg sets its own mm width. */
    .label > .code { padding: 0; flex: 1 1 0; min-height: 4mm; max-height: 20mm; display: flex; justify-content: center; }
    .code svg { display: block; height: 100%; flex: none; }
    .digits { font-size: ${c.small ? 8 : 10}px; font-weight: 600; letter-spacing: .6px; white-space: nowrap; }
  </style></head><body>${labels}</body></html>`;
}

export function printLabels(opts) {
  return printDocument(labelDocument(opts));
}
