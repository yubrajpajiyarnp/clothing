import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PosDatabase } from '../../lib/db/index.js';
import { ensureRetailCommerceSchema } from '../../lib/retail-commerce-schema.js';
import { ensureRetailOnlineOrderSchema } from '../../lib/retail-online-orders.js';
import { trackPublicOrder } from '../../lib/retail-public-orders.js';

const file = path.join(os.tmpdir(), `store-track-${process.pid}-${Date.now()}.db`);
const db = new PosDatabase(file);

test.after(async () => {
  await db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
});

test('track finds an order by number and phone digits, with or without country code', async () => {
  await ensureRetailCommerceSchema(db);
  await ensureRetailOnlineOrderSchema(db);
  const expires = new Date(Date.now() + 3600000).toISOString();
  const inserted = await db.run(
    `INSERT INTO retail_online_orders
      (order_number, source, customer_name, customer_phone, fulfillment_type, status, payment_status, subtotal, total, owner_hash, reservation_expires_at)
     VALUES ('WEB-TRACK1', 'WEBSITE', 'Pratik', '+9779863995341', 'PICKUP', 'CONFIRMED', 'UNPAID', 444, 444, 'hash', ?)`,
    [expires]
  );
  const id = inserted.lastInsertRowid;
  await db.run(
    `INSERT INTO retail_online_order_lines (retail_online_order_id, variant_id, quantity, unit_price, product_name_snapshot, variant_name_snapshot)
     VALUES (?, 1, 1, 444, 'Clip', 'Standard')`,
    [id]
  );

  const found = await trackPublicOrder(db, { order_number: 'web-track1', phone: '9863995341' });
  assert.equal(found.order_number, 'WEB-TRACK1');
  assert.equal(found.status, 'CONFIRMED');
  assert.equal(found.can_cancel, false);
  assert.equal(found.customer_phone, undefined);

  await assert.rejects(trackPublicOrder(db, { order_number: 'WEB-TRACK1', phone: '9800000000' }), /No order matched/);
  await assert.rejects(trackPublicOrder(db, { order_number: 'WEB-MISSING', phone: '9863995341' }), /No order matched/);
});
