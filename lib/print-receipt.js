/**
 * Shared thermal-receipt print system. One place owns the @page / @media print
 * CSS so every receipt and statement prints identically and can
 * switch between 80mm and 58mm printers from Settings — no per-page CSS.
 *
 * Callers build only the receipt <body> markup (using the class helpers below)
 * and hand it to openReceiptPrint({ size, body }).
 */

// body width is the printable area; thermal heads waste ~4-8mm of the paper.
// Sizes tuned so 58mm keeps proportionally the same scale as 80mm rather than
// just shrinking the same pixel values into a narrower box.
export const RECEIPT_SIZES = {
  '58': { page: '58mm', body: '48mm', base: 11, name: 14, doctype: 10, total: 13 },
  '80': { page: '80mm', body: '72mm', base: 12, name: 16, doctype: 11, total: 15 },
  'a4': { page: 'A4', body: '190mm', base: 12, name: 22, doctype: 14, total: 17 },
};

export function normalizeSize(size) {
  const s = String(size || '80').toLowerCase().replace('mm', '').trim();
  return RECEIPT_SIZES[s] ? s : '80';
}

/**
 * Money formatter shared by every receipt template. One place decides the
 * currency style so nothing prints "Rs 250" next to "250.00" next to
 * "Rs.250.00". Values are already-finalized numbers from the billing layer —
 * this only formats, it never computes.
 * @param {number} amount
 * @param {{ prefix?: boolean, sign?: boolean }} opts  prefix: show "Rs. "; sign: show +/- for signed deltas.
 */
export function formatReceiptMoney(amount, { prefix = false, sign = false } = {}) {
  const n = Number(amount) || 0;
  const abs = Math.abs(n);
  const grouped = abs.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signStr = sign ? (n < 0 ? '−' : n > 0 ? '+' : '') : (n < 0 ? '-' : '');
  return `${signStr}${prefix ? 'Rs. ' : ''}${grouped}`;
}

/** The full <style> block for a given paper size. `offsetX` (mm) nudges for printers whose print area is off-centre. */
export function receiptStyle(size = '80', offsetX = 0) {
  const c = RECEIPT_SIZES[normalizeSize(size)];
  const shift = Math.max(-10, Math.min(10, Number(offsetX) || 0));
  const padY = '3mm 2.2mm';
  const lh = 1.35;
  return `<style>
    @media print { @page { ${c.page === 'A4' ? 'size: A4; margin: 10mm;' : 'margin: 0;'} } }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: ${c.body}; }
    body { max-width: ${c.body}; margin: 0 0 0 ${shift}mm; padding: ${padY};
      font-family: Arial, Helvetica, 'Segoe UI', system-ui, sans-serif;
      font-size: ${c.base}px; line-height: ${lh}; background: #fff; color: #000;
      -webkit-print-color-adjust: exact; print-color-adjust: exact; }

    .r-center { text-align: center; }
    .r-b { font-weight: bold; }
    .r-sm { font-size: ${c.base - 1}px; }
    .r-xs { font-size: ${c.base - 2}px; color: #333; }
    .r-num { font-variant-numeric: tabular-nums; font-feature-settings: 'tnum' 1; }

    /* Header: shop identity, largest text on the receipt */
    .r-head { text-align: center; padding-bottom: 3mm; }
    .r-name { font-size: ${c.name}px; font-weight: 800; letter-spacing: .2px; line-height: 1.15; }
    .r-head .r-sm { display: block; color: #111; margin-top: 1px; }

    /* Document type banner: what kind of document this is (receipt, statement) */
    .r-doctype { text-align: center; border-top: 1px solid #000; border-bottom: 1px solid #000;
      padding: 1.6mm 0; margin-bottom: 2.5mm; }
    .r-doctype .r-b { font-size: ${c.doctype}px; letter-spacing: .5px; }
    .r-doctype .r-tag { font-size: ${c.base - 2}px; margin-top: 1px; }

    /* Two-column metadata grid: label-free pairs, compact rows */
    .r-meta { margin-bottom: 2.2mm; }
    .r-meta-row { display: flex; justify-content: space-between; gap: 6px; margin: 1px 0; font-size: ${c.base - 1}px; }
    .r-meta-row .l { color: #000; }
    .r-meta-row .v { font-weight: 600; text-align: right; }
    .r-meta-full { margin: 1px 0; font-size: ${c.base - 1}px; }

    .r-hr { border-top: 1px dashed #000; margin: 2mm 0; }

    /* Item table */
    table { width: 100%; border-collapse: collapse; margin: 1mm 0 2mm; }
    thead th { border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 1.4mm 0;
      text-align: left; font-size: ${c.base - 2}px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; }
    tbody td { padding: 1.1mm 0; font-size: ${c.base - 1}px; vertical-align: top; }
    tbody tr.r-item-sub td { padding-top: 0; padding-bottom: 1.4mm; }
    .c-qty { width: 11%; text-align: center; }
    .c-name { width: 47%; text-align: left; padding-right: 2px; word-break: break-word; }
    .c-price { width: 20%; text-align: right; }
    .c-total { width: 22%; text-align: right; }
    .r-mod { font-size: ${c.base - 3}px; color: #222; padding-left: 2px; line-height: 1.25; }

    /* Totals */
    .r-row { display: flex; justify-content: space-between; margin: 1px 0; font-size: ${c.base - 1}px; }
    .r-totals { margin-top: 1mm; }
    .r-grand { border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 1.8mm 0;
      margin: 1.5mm 0; display: flex; justify-content: space-between; align-items: baseline;
      font-size: ${c.total}px; font-weight: 800; }

    /* Footer */
    .r-foot { text-align: center; padding-top: 2mm; font-size: ${c.base - 2}px; line-height: 1.4; }
    .r-foot .r-thanks { font-size: ${c.base - 1}px; font-weight: 700; margin-bottom: 1px; }
    .r-qr { display: block; margin: 2mm auto; width: ${c.body === '48mm' ? '28mm' : '38mm'}; max-width: 80%; }
  </style>`;
}

/**
 * The full printable page for a receipt body, without printing it.
 * The Printer settings page shows this in its live preview, so the preview is
 * exactly what comes off the printer.
 * @param {{ title?: string, size?: string, body?: string, offsetX?: number }} opts
 */
export function receiptDocument({ title = 'Receipt', size = '80', body = '', offsetX = 0 } = {}) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title>${receiptStyle(size, offsetX)}</head><body>${body}</body></html>`;
}

/**
 * Print a full HTML document from a hidden iframe. Used for every print in the
 * app: no pop-up (so no pop-up blocker, even after an await), only this
 * document reaches the printer, and the frame is removed only after printing
 * finishes (closing early cancels the print on Android Chrome and Safari).
 * `onReady(doc)` runs after images load, just before the dialog opens.
 */
export function printDocument(html, { onReady } = {}) {
  document.querySelectorAll('iframe[data-print-frame]').forEach((old) => old.remove());
  const frame = document.createElement('iframe');
  frame.setAttribute('data-print-frame', '');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:100px;border:0;';
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = win.document;
  doc.open();
  doc.write(html);
  doc.close();
  const pending = [...doc.images].filter((img) => !img.complete).map((img) => new Promise((done) => { img.onload = done; img.onerror = done; }));
  Promise.all(pending).then(() => {
    onReady?.(doc);
    win.onafterprint = () => setTimeout(() => frame.remove(), 0);
    win.focus();
    win.print();
  });
  return true;
}

/** Thermal page height for content this tall; never shorter than the paper is wide, or the browser flips it to landscape. */
export function thermalPageHeight(widthMm, contentPx) {
  return Math.max(widthMm + 1, Math.ceil((contentPx * 25.4) / 96 + 4));
}

/**
 * Print a receipt body with the shared thermal CSS.
 * `body` is receipt markup only (no <html>/<head>/<style>).
 * @param {{ title?: string, size?: string, body?: string, offsetX?: number }} opts
 */
export function openReceiptPrint(page = {}) {
  const { page: paper } = RECEIPT_SIZES[normalizeSize(page.size)];
  return printDocument(receiptDocument(page), {
    // Thermal rolls have no fixed length: size the page to the receipt itself so the
    // driver neither shrinks it onto its default sheet nor feeds blank paper.
    onReady: (doc) => {
      if (paper === 'A4') return;
      const style = doc.createElement('style');
      style.textContent = `@page { size: ${paper} ${thermalPageHeight(parseFloat(paper), doc.documentElement.scrollHeight)}mm; margin: 0; }`;
      doc.head.appendChild(style);
    },
  });
}
