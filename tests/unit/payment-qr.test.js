import test from 'node:test';
import assert from 'node:assert/strict';
import { emvCrc, emvWithAmount, isEmvQr, paymentQrSvg } from '../../lib/payment-qr.js';

const tlv = (tag, value) => `${tag}${String(value.length).padStart(2, '0')}${value}`;
const withCrc = (body) => `${body}6304${emvCrc(`${body}6304`)}`;
const staticQr = withCrc([
  tlv('00', '01'), tlv('01', '11'), tlv('26', tlv('00', 'fonepay.com') + tlv('01', '2222000012345')),
  tlv('52', '5812'), tlv('53', '524'), tlv('58', 'NP'), tlv('59', '99 Shop'), tlv('60', 'Surkhet'),
].join(''));
const crcOk = (qr) => emvCrc(qr.slice(0, -4)) === qr.slice(-4);

test('CRC-16/CCITT-FALSE check value', () => {
  assert.equal(emvCrc('123456789'), '29B1');
});

test('static merchant QR gets the amount and stays valid', () => {
  assert.ok(isEmvQr(staticQr));
  const qr = emvWithAmount(staticQr, 1722);
  assert.ok(qr.startsWith('000201010212'));
  assert.ok(qr.includes('5303524' + '54071722.00' + '5802NP'));
  assert.ok(qr.includes('5907' + '99 Shop'));
  assert.ok(crcOk(qr));
});

test('applying an amount twice replaces it', () => {
  const qr = emvWithAmount(emvWithAmount(staticQr, 1722), 50.5);
  assert.ok(qr.includes('540550.50'));
  assert.ok(!qr.includes('1722.00'));
  assert.ok(crcOk(qr));
});

test('non-EMVCo payloads are rejected', () => {
  for (const p of ['{"eSewa_id":"9800000001"}', 'https://example.com/pay', '', null]) assert.equal(isEmvQr(p), false);
});

test('print SVG only for EMVCo with an amount', () => {
  assert.equal(paymentQrSvg(staticQr, 0), '');
  assert.equal(paymentQrSvg('https://example.com/pay', 100), '');
  assert.match(paymentQrSvg(staticQr, 100), /^<svg /);
});
