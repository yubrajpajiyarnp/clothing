import test from 'node:test';
import assert from 'node:assert/strict';
import { barcodeLayout, barcodeSvg, labelDocument, resolveLabelSettings } from '../../lib/print-labels.js';
import { thermalPageHeight } from '../../lib/print-receipt.js';
import { PRINTER_DEFAULTS, printerSettingsPayload } from '../../lib/printer-settings.js';

const svg = (value) => `<svg data-code="${value}"></svg>`;
const row = { name: 'Soap <B>', barcode: '2000000000017', price: 50, mrp: 60, sku: 'S1' };

test('normal orientation sends the sticker size as the page', () => {
  const html = labelDocument({ rows: [row, row], settings: { label_width_mm: '30', label_height_mm: '20' }, svg });
  assert.match(html, /size: 30mm 20mm;/);
  assert.doesNotMatch(html, /rotate\(90deg\)/);
  assert.equal(html.match(/class="page"/g).length, 2);
  assert.match(html, /Soap &lt;B&gt;/);
});

test('a roll with 3 stickers across prints one row per page', () => {
  const settings = { label_width_mm: '32', label_height_mm: '25', label_columns: '3', label_column_gap_mm: '3' };
  const html = labelDocument({ rows: [row, row, row, row], settings, svg });
  assert.match(html, /size: 102mm 25mm;/);
  assert.equal(html.match(/class="page"/g).length, 2);
  assert.equal(html.match(/class="label"/g).length, 4);
  assert.match(html, /left:70mm/);
  assert.equal(resolveLabelSettings({ label_columns: '3', label_width_mm: '32', label_column_gap_mm: '3', label_orientation: 'rotate' }).pageH, 102);
});

test('rotate sends a portrait page and turns the content', () => {
  const html = labelDocument({ rows: [row], settings: { label_width_mm: '30', label_height_mm: '20', label_orientation: 'rotate' }, svg });
  assert.match(html, /size: 20mm 30mm;/);
  assert.match(html, /translateX\(20mm\) rotate\(90deg\)/);
});

test('printer mode sends no page size; bad numbers fall back and clamp', () => {
  assert.doesNotMatch(labelDocument({ rows: [row], settings: { label_orientation: 'printer' }, svg }), /@page \{ size/);
  const c = resolveLabelSettings({ label_width_mm: 'x', label_offset_x_mm: '99', label_orientation: 'weird' });
  assert.equal(c.w, 30);
  assert.equal(c.dx, 10);
  assert.equal(c.orientation, 'normal');
  assert.equal(printerSettingsPayload({ label_show_sku: false }).label_show_sku, 'false');
  assert.equal(PRINTER_DEFAULTS.label_orientation, 'normal');
});

test('a short thermal receipt never gets a page shorter than its width (would print landscape)', () => {
  assert.equal(thermalPageHeight(80, 100), 81);
  assert.equal(thermalPageHeight(80, 1500), Math.ceil((1500 * 25.4) / 96 + 4));
});

test('bars are whole printer dots with quiet zones; valid retail numbers print as EAN', () => {
  const c = resolveLabelSettings({ label_width_mm: '30' });
  const shop = barcodeLayout('2000000000015', c);
  assert.equal(shop.format, 'EAN13');
  assert.equal(shop.total, 11 + 95 + 7);
  assert.equal(shop.dots, 2);
  assert.ok(shop.total * shop.module <= 29);
  assert.equal(barcodeLayout('2000000000015', resolveLabelSettings({ label_printer_dpi: '300' })).dots, 3);
  assert.equal(barcodeLayout('2000000000017', c).format, 'CODE128'); // wrong check digit
  assert.equal(barcodeLayout('036000291452', c).format, 'UPC');
  assert.equal(barcodeLayout('INT-1699999999999-AB12', c).dots, 1); // too long for 30 mm
  assert.match(barcodeSvg('2000000000015', c), /viewBox="0 0 113 1"[^>]*width:28.2778mm/);
});
