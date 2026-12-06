import assert from 'node:assert/strict';
import test from 'node:test';
import { ean13CheckDigit, settleBarcodes, shopBarcode } from '../../lib/shop-barcode.js';

test('one variant keeps its barcode on the product and the variant', () => {
  const settled = settleBarcodes(['111']);
  assert.equal(settled.productBarcode, '111');
  assert.deepEqual(settled.stored, ['111']);
});

test('different barcodes stay on each variant', () => {
  const settled = settleBarcodes(['111', '222', '333']);
  assert.equal(settled.productBarcode, null);
  assert.deepEqual(settled.stored, ['111', '222', '333']);
});

test('one shared barcode is stored on the product even when another variant has its own', () => {
  const settled = settleBarcodes(['111', '111', '222']);
  assert.equal(settled.productBarcode, '111');
  assert.deepEqual(settled.stored, [null, null, '222']);
});

test('two different shared barcodes are rejected', () => {
  assert.throws(() => settleBarcodes(['111', '111', '222', '222']), /one barcode can be shared/);
});

test('every shop barcode is a 13-digit in-store code with a valid check digit', () => {
  for (let i = 0; i < 20; i += 1) {
    const code = shopBarcode();
    assert.match(code, /^2\d{12}$/);
    assert.equal(code.at(-1), ean13CheckDigit(code.slice(0, 12)));
  }
});
