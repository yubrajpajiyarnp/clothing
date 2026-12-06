/**
 * The shop's own barcode for items that came without one: a 13-digit EAN-13
 * number starting with 2. GS1 keeps the 2xx range for in-store codes, so it can
 * never clash with a maker's barcode, and every till scanner reads it.
 * Works in the browser and on the server (both have crypto.getRandomValues).
 */
export function ean13CheckDigit(twelveDigits) {
  const sum = [...twelveDigits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

export function shopBarcode() {
  const body = `2${Array.from(globalThis.crypto.getRandomValues(new Uint8Array(11)), (byte) => byte % 10).join('')}`;
  return body + ean13CheckDigit(body);
}

/** Codes this system made itself: today's numbers and the older INT-… codes. */
export const isShopBarcode = (code) => /^INT-/.test(String(code || '')) || /^2\d{12}$/.test(String(code || ''));

/**
 * Variants of one product may share a barcode, or each may have its own.
 * The variant column is unique in the database, so a code used by several
 * variants is stored once on the product and those variants keep a null column.
 * A code used by one variant stays on that variant. One variant keeps the code
 * on both the product and the variant, which is how a simple product already scans.
 */
export function settleBarcodes(codes) {
  const list = codes.map((code) => String(code || '').trim());
  if (!list.length || list.some((code) => !code)) {
    throw Object.assign(new Error('Each variant needs a barcode.'), { status: 400 });
  }
  const counts = new Map();
  for (const code of list) counts.set(code, (counts.get(code) || 0) + 1);
  const shared = [...counts].filter(([, count]) => count > 1).map(([code]) => code);
  if (shared.length > 1) {
    throw Object.assign(new Error('Only one barcode can be shared by several variants. Use that one code for all of them, or give each variant its own.'), { status: 409 });
  }
  if (list.length === 1) return { productBarcode: list[0], stored: list };
  if (shared.length === 1) {
    const code = shared[0];
    return { productBarcode: code, stored: list.map((value) => (value === code ? null : value)) };
  }
  return { productBarcode: null, stored: list };
}
