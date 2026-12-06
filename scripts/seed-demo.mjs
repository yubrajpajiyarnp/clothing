import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import Database from '../lib/db/index.js';
import { ensureAccountingSchema, postExpenseJournal, primaryBankAccountId } from '../lib/accounting.js';
import { finalizeReconciliation, reconciliationView, toggleReconciled } from '../lib/accounting-reconcile.js';
import { paySupplier } from '../lib/accounting-suppliers.js';
import { addBusinessInvestment } from '../lib/business-funding.js';
import { createSavingsDeposit } from '../lib/savings.js';
import { businessDaySummary, closeBusinessDay, openBusinessDay } from '../lib/business-days.js';
import { ensureRetailCommerceSchema } from '../lib/retail-commerce-schema.js';
import { ensureStandardVariant } from '../lib/product-variants.js';
import { setVariantAttributes } from '../lib/product-catalog.js';
import { createLocation, getDefaultLocation } from '../lib/retail-inventory.js';
import { approvePurchaseOrder, createGoodsReceipt, createPurchaseOrder, postGoodsReceipt, submitPurchaseOrder } from '../lib/retail-purchasing.js';
import { checkoutSale, holdSale, quoteRetailSale } from '../lib/retail-sales.js';
import { createReturn, postReturn } from '../lib/retail-returns.js';
import { collectRetailCredit } from '../lib/retail-receivables.js';
import { issueStoreCredit } from '../lib/retail-store-credit.js';
import { ensureRetailOnlineOrderSchema, fulfillOrder, updateOnlineOrderStatus } from '../lib/retail-online-orders.js';
import { ensureRetailReservationSchema } from '../lib/retail-reservations.js';
import { ensureRetailPromotionSchema } from '../lib/retail-promotions.js';
import { savePriceList } from '../lib/retail-price-management.js';
import { quoteOnlineCart } from '../lib/retail-storefront.js';
import { cancelPublicOrder, placePublicOrder } from '../lib/retail-public-orders.js';
import { hashToken, registerCustomerProfile } from '../lib/retail-public-security.js';
import { setCustomerRecoveryOptions } from '../lib/customer-profile-settings.js';
import { addProductReview } from '../lib/product-reviews.js';
import { createWarrantyClaim, saveWarrantyPolicy } from '../lib/retail-warranty.js';
import { createTransfer, dispatchTransfer, receiveTransfer } from '../lib/retail-transfers.js';
import { createStockCount, setCountQuantity } from '../lib/retail-stock-counts.js';
import { ensureRetailInventoryAdjustmentsSchema, recordDamage } from '../lib/retail-inventory-adjustments.js';
import { createDepartment, createDesignation, ensureHrmSchema, saveAttendanceRegister } from '../lib/hrm.js';
import { ensurePayrollSchema, recordAdvance, recordPayment } from '../lib/payroll.js';
import { runRetailReconciliation } from '../lib/retail-reconciliation.js';
import { ensureColumn } from '../lib/db/schema-helpers.js';
import { getNepaliDateString } from '../lib/time-utils.js';
import { saveSiteContent } from '../lib/site-content.js';
import { fallbackStorefrontImage } from '../lib/storefront-seed-images.js';

if (process.env.DATABASE_URL || process.env.VERCEL === '1' || process.env.SKIP_DB_ON_BUILD === '1') {
  throw new Error('Run the demo seed with a local SQLite environment.');
}
const databaseName = process.argv[2] || `shop99-demo-${randomBytes(4).toString('hex')}.db`;
if (!/^shop99-demo-[a-z0-9-]+\.db$/.test(databaseName)) {
  throw new Error('Choose a new database name such as shop99-demo-training.db.');
}
mkdirSync('databases', { recursive: true });
writeFileSync('databases/' + databaseName, '', { flag: 'wx' });
process.env.DB_NAME = databaseName;

const catalog = [
  ['Hair Clips', 'Berry Cloud Claw Clip', 'A glossy berry claw for quick updos.', 149, 65, 42],
  ['Hair Clips', 'Petal Cloud Claw Clip', 'A soft petal-pink clip with a rounded profile.', 149, 65, 38],
  ['Hair Clips', 'Sky Gingham Cloud Claw Clip', 'A blue gingham claw with a comfortable spring.', 179, 75, 27],
  ['Hair Clips', 'Blush Gingham Triangle Claw Clip', 'A triangular gingham clip for everyday wear.', 159, 68, 24],
  ['Hair Clips', 'Heart Crown Claw Clip', 'A heart-shaped accent clip.', 189, 82, 26],
  ['Hair Clips', 'Ivory Bow Claw Clip', 'An ivory bow with tiny floral details.', 219, 93, 32],
  ['Hair Clips', 'Pearl & Bow Claw Set', 'A coordinated set with pearls and bows.', 349, 145, 16],
  ['Charms & Keychains', 'Glazed Cherry Duo Keychain', 'Two glazed cherries on a gold-tone ring.', 199, 85, 28],
  ['Charms & Keychains', 'Cherry Bag Charm', 'A glossy cherry duo for handbags and backpacks.', 229, 98, 30],
  ['Charms & Keychains', 'Mystery Charm Keychain Mix', 'Assorted playful charms in a surprise mix.', 129, 51, 2],
  ['Beauty Essentials', 'Velvet Lip Tint', 'A buildable tint with a soft finish.', 399, 154, 25, 'batch'],
  ['Beauty Essentials', 'Daily Sunscreen SPF 50', 'A lightweight daily sunscreen.', 749, 320, 20, 'batch'],
  ['Beauty Essentials', 'Gentle Cleansing Balm', 'A soft balm for removing makeup.', 629, 255, 0],
  ['Beauty Essentials', 'Hydrating Lip Balm', 'A pocket-sized balm for dry lips.', 249, 100, 30],
  ['Beauty Essentials', 'Makeup Sponge Duo', 'Two soft sponges for blending and touch-ups.', 279, 115, 22],
  ['Beauty Tools', 'Travel Hair Dryer', 'A compact dryer with a folding handle.', 2499, 1120, 6, 'serial'],
  ['Beauty Tools', 'Detangling Brush', 'Flexible bristles for everyday detangling.', 349, 138, 24],
  ['Beauty Tools', 'Satin Heatless Curl Set', 'A soft overnight curling set with two ties.', 559, 235, 20],
];

const db = Database.getInstance();
const samplePassword = 'DemoShop2026!';
const today = getNepaliDateString();
const dateOffset = days => {
  const date = new Date(today + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const insert = async (sql, bindings) => Number((await db.run(sql, bindings)).lastInsertRowid);

try {
  await ensureAccountingSchema(db);
  await ensureRetailCommerceSchema(db);
  await ensureRetailOnlineOrderSchema(db);
  await ensureRetailReservationSchema(db);
  await ensureRetailPromotionSchema(db);
  await ensureRetailInventoryAdjustmentsSchema(db);
  await ensureHrmSchema(db);
  await ensurePayrollSchema(db);
  for (const [column, definition] of [['purchase_date', 'TEXT'], ['supplier', 'TEXT'], ['payment_method', 'TEXT'], ['logged_by', 'INTEGER']]) {
    await ensureColumn(db, 'expenses', column, definition);
  }
  await db.run("UPDATE retail_online_settings SET enabled=1,delivery_enabled=1,delivery_fee=100,manual_payment_enabled=1,payment_instructions='Demo payment only. Use reference DEMO-QR at the counter.' WHERE id=1");
  await saveSiteContent(db, { 'shop.name': '99 Shop Demo', 'shop.short_name': '99 Shop Demo', 'shop.brand_sub': 'TRAINING STORE · SURKHET',
    'contact.phone_display': '+977 980-000-0100', 'contact.whatsapp_number': '9779800000100',
    'contact.street_address': 'Demo storefront, Birendranagar', 'contact.delivery_note': 'Training store only. Pickup and local delivery are simulated.' });
  await db.run("UPDATE system_settings SET setting_value='99 Shop Demo' WHERE setting_key='shop_name'");
  await setCustomerRecoveryOptions(db, { password: ['sms', 'whatsapp', 'in_store'], username: ['whatsapp', 'phone', 'in_store'], email: '' });

  const admin = await db.get("SELECT id,role,full_name FROM users WHERE username='admin'");
  const cashier = await db.get("SELECT id FROM users WHERE username='sita'");
  const location = await getDefaultLocation(db);
  const backroom = await createLocation(db, { name: 'Demo Backroom', code: 'DEMO-BACK', locationType: 'warehouse' });
  const suppliers = [];
  for (const name of ['Demo Himalayan Accessories', 'Demo Beauty Distribution', 'Demo Salon Supply']) {
    suppliers.push(await insert('INSERT INTO suppliers(name,normalized_name) VALUES (?,?)', [name, name.toLowerCase()]));
  }

  const profileFixtures = ['Maya Demo', 'Asha Demo', 'Nisha Demo'];
  const customers = [];
  for (const [i, name] of profileFixtures.entries()) {
    const username = name.split(' ')[0].toLowerCase() + '.demo';
    await registerCustomerProfile(db, { name, username, phone: '980000010' + i, password: samplePassword });
    const { customer_id: id } = await db.get('SELECT customer_id FROM retail_customer_accounts WHERE username=?', [username]);
    await db.run('UPDATE customers SET phone=?,phone_digits=?,credit_limit=?,is_vip=? WHERE id=?', ['980000010' + i, '980000010' + i, 2500, i === 0 ? 1 : 0, id]);
    customers.push(id);
  }
  for (const [i, name] of ['Bina Demo', 'Rupa Demo', 'Suman Demo', 'Nima Demo', 'Kiran Demo'].entries()) {
    customers.push(await insert('INSERT INTO customers(name,phone,phone_digits,credit_limit) VALUES (?,?,?,?)', [name, '980000020' + i, '980000020' + i, 1800]));
  }

  const categories = new Map();
  const items = [];
  for (const [i, [category, name, description, price, cost, stock, tracking = 'none']] of catalog.entries()) {
    if (!categories.has(category)) categories.set(category, await insert('INSERT INTO product_categories(name,display_order) VALUES (?,?)', [category, categories.size + 1]));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    const sku = 'DEMO-' + String(i + 1).padStart(3, '0');
    const barcode = String(990100 + i);
    const productId = await insert(`
      INSERT INTO products(name,description,category_id,base_price,online_slug,image_url,barcode,sku,unit,featured,online_sort)
      VALUES (?,?,?,?,?,?,?,?,'pcs',?,?)`,
    [name, description, categories.get(category), price, slug, fallbackStorefrontImage(name), barcode, sku, i < 8 ? 1 : 0, i]);
    const [variant] = await ensureStandardVariant(db, productId, { price, stockUnit: 'pcs' });
    await db.run('UPDATE product_variants SET sku=?,barcode=?,tracking_mode=?,reorder_point=?,reorder_quantity=?,mrp=? WHERE id=?',
      [sku, barcode, tracking, 5, 12, Math.ceil(price * 1.2), variant.id]);
    const supplier = category === 'Beauty Tools' ? 2 : category === 'Beauty Essentials' ? 1 : 0;
    items.push({ productId, variantId: variant.id, name, slug, price, cost, stock, tracking, supplier });
    if (i < 8) await setVariantAttributes(db, variant.id, { Colour: ['Berry', 'Pink', 'Sky', 'Blush', 'Poppy', 'Ivory', 'Pearl', 'Cherry'][i] });
  }
  const tint = items[10];
  await setVariantAttributes(db, tint.variantId, { Shade: 'Ruby', Finish: 'Velvet' });
  await db.run("UPDATE product_variants SET variant_name='Ruby' WHERE id=?", [tint.variantId]);
  const rose = await insert("INSERT INTO product_variants(product_id,variant_name,sku,barcode,price,tracking_mode,stock_unit) VALUES (?,'Rose','DEMO-011-R','990199',419,'batch','pcs')", [tint.productId]);
  await setVariantAttributes(db, rose, { Shade: 'Rose', Finish: 'Velvet' });
  items.push({ ...tint, variantId: rose, stock: 18, price: 419, cost: 165 });
  await db.run("UPDATE product_attributes SET online_filter=1 WHERE name IN ('Colour','Shade','Finish')");

  async function start(offset, cash = 12000) {
    const date = dateOffset(offset);
    const day = await openBusinessDay(db, { business_date: date, opening_cash: cash, opening_note: 'Demo opening float',
      ...(offset === 0 ? { action: 'start_next', confirm_next_day: true } : {}) }, admin);
    if (offset !== 0) await openBusinessDay(db, { action: 'continue_stale', confirm_continue_stale: true, reason: 'Seed a historical demo trading day' }, admin);
    return day;
  }

  async function recordSale(lines, customerId, payment = 'cash', cashierId = cashier.id) {
    const quote = await quoteRetailSale(db, { lines, customer_id: customerId });
    assert.deepEqual(quote.conflicts, []);
    const total = quote.total;
    const paymentFor = (method, amount) => ({ method, amount, ...(method === 'cash' ? { cash_tendered: amount } : {}), ...(method === 'online' ? { reference: 'DEMO-PAYMENT' } : {}) });
    const part = Math.floor(total / 2);
    const payments = payment === 'split'
      ? [paymentFor('cash', part), paymentFor('online', total - part)]
      : payment === 'credit'
        ? [paymentFor('cash', part), paymentFor('credit', total - part)]
        : payment === 'store_credit'
          ? [paymentFor('store_credit', 50), paymentFor('cash', total - 50)]
          : [paymentFor(payment, total)];
    const held = await holdSale(db, { lines, customerId, cashierId });
    return checkoutSale(db, held.id, { payments, allowCredit: true, cashierId, customerId, expectedTotal: total });
  }

  async function expense(day, description, amount, category) {
    await db.transaction(async tx => {
      const row = await tx.run(`INSERT INTO expenses(description,category,amount,expense_date,purchase_date,payment_method,logged_by,business_day_id)
        VALUES (?,?,?,?,?,'cash',?,?)`, [description, category, amount, day.business_date, day.business_date, admin.id, day.id]);
      await postExpenseJournal(tx, { id: row.lastInsertRowid, description, category, amount, expense_date: day.business_date,
        payment_method: 'cash', logged_by: admin.id, business_day_id: day.id });
    });
  }

  async function close(day) {
    const summary = await businessDaySummary(db, day);
    await closeBusinessDay(db, { counted_cash: summary.cash.expected_cash, closing_note: 'Demo count matches expected cash.' }, admin);
    return summary.cash.expected_cash;
  }

  console.log('Receiving stock and creating trading history');
  const first = await start(-12);
  for (const [i, supplierId] of suppliers.entries()) {
    const lines = items.filter(item => item.supplier === i && item.stock).map(item => ({
      variantId: item.variantId, quantityReceived: item.stock, unitCost: item.cost,
      ...(item.tracking === 'serial' ? { serialNumbers: Array.from({ length: item.stock }, (_, n) => 'DEMO-DRYER-' + String(n + 1).padStart(3, '0')) } : {}),
      ...(item.tracking === 'batch' ? { batches: [{ batchNumber: 'DEMO-BATCH-' + item.variantId, expiryDate: dateOffset(item.variantId === items[11].variantId ? 21 : 180), quantity: item.stock }] } : {}),
    }));
    const receipt = await createGoodsReceipt(db, { supplierId, invoiceNumber: 'DEMO-OPEN-' + (i + 1), locationId: location.id, paymentMethod: 'credit', lines });
    await postGoodsReceipt(db, receipt.id, { postedBy: admin.id, businessDayId: first.id });
  }
  for (let i = 0; i < 7; i++) {
    await recordSale([{ variant_id: items[i].variantId, quantity: i % 2 + 1 }], customers[i], i % 3 === 0 ? 'split' : 'cash');
  }
  await expense(first, 'Receipt rolls and packaging', 460, 'Shop supplies');
  for (let i = 0; i < 8; i++) {
    await recordSale([{ variant_id: items[(i + 3) % 9].variantId, quantity: i % 3 + 1 }], customers[i], i % 3 === 0 ? 'online' : 'cash');
  }
  const historicalTime = first.business_date + ' 06:30:00';
  await db.run(`UPDATE retail_sales SET created_at=?,held_at=?,completed_at=?,updated_at=?
    WHERE business_day_id=? AND status='COMPLETED'`,
  [historicalTime, historicalTime, historicalTime, historicalTime, first.id]);
  await expense(first, 'Local delivery reimbursements', 320, 'Operations');
  const day = await start(0, await close(first));
  for (let i = 0; i < 10; i++) {
    await recordSale([{ variant_id: items[(i + 5) % 9].variantId, quantity: i % 3 + 1 }], customers[i % customers.length], i % 3 === 0 ? 'online' : 'cash');
  }

  console.log('Creating returns, credit, inventory workflows and staff records');
  const credit = await recordSale([{ variant_id: items[6].variantId, quantity: 2 }], customers[1], 'credit');
  await collectRetailCredit(db, { saleId: credit.id, amount: 100, actorId: admin.id, businessDayId: day.id, externalRef: 'demo-credit-collection' });
  await issueStoreCredit(db, { customerId: customers[0], amount: 150, createdBy: admin.id, businessDayId: day.id, reason: 'Demo goodwill credit' });
  await recordSale([{ variant_id: tint.variantId, quantity: 1 }], customers[0], 'store_credit');
  const returned = await recordSale([{ variant_id: items[4].variantId, quantity: 2 }], customers[2]);
  const ret = await createReturn(db, { originalSaleId: returned.id, cashierId: cashier.id,
    lines: [{ originalSaleLineId: returned.lines[0].id, quantity: 1, condition: 'UNOPENED', disposition: 'RETURN_TO_SELLABLE' }] });
  await postReturn(db, ret.id, { postedBy: admin.id, refundMethod: 'cash', idempotencyKey: 'demo-return' });
  await saveWarrantyPolicy(db, { name: 'Demo electrical coverage', scope: 'SKU', scope_key: 'DEMO-016', duration: 12, duration_unit: 'MONTHS',
    coverage: 'Motor and switch faults', proof_required: true, replacement_rule: 'ORIGINAL_EXPIRY' }, admin.id);
  const serial = 'DEMO-DRYER-001';
  const warrantied = await recordSale([{ variant_id: items[15].variantId, quantity: 1, serial_numbers: [serial] }], customers[0]);
  await createWarrantyClaim(db, { sale_line_id: warrantied.lines[0].id, serial_number: serial, issue: 'Power switch',
    description: 'The switch sometimes stops responding after several minutes.', proof: true, idempotency_key: 'demo-claim' },
  { actorId: admin.id, customerId: customers[0] });
  await holdSale(db, { cashierId: cashier.id, customerId: customers[3], lines: [{ variant_id: items[1].variantId, quantity: 2 }] });
  const po = await createPurchaseOrder(db, { supplierId: suppliers[0], locationId: location.id, createdBy: admin.id,
    expected_date: dateOffset(4), notes: 'Replenish popular accessories for the weekend',
    lines: [{ variantId: items[9].variantId, orderedQuantity: 24, unitCost: items[9].cost }] });
  await submitPurchaseOrder(db, po.id, { submittedBy: admin.id });
  const approved = await createPurchaseOrder(db, { supplierId: suppliers[1], locationId: location.id, createdBy: admin.id,
    expected_date: dateOffset(6), notes: 'Awaiting a restock of cleansing balm',
    lines: [{ variantId: items[12].variantId, orderedQuantity: 16, unitCost: items[12].cost }] });
  await submitPurchaseOrder(db, approved.id, { submittedBy: admin.id });
  await approvePurchaseOrder(db, approved.id, { approvedBy: admin.id });
  const transfer = await createTransfer(db, { sourceLocationId: location.id, destinationLocationId: backroom.id,
    requestedBy: admin.id, notes: 'Move reserve stock off the sales floor', lines: [{ variantId: items[0].variantId, quantity: 4 }] });
  await dispatchTransfer(db, transfer.id, { dispatchedBy: admin.id });
  await receiveTransfer(db, transfer.id, { receivedBy: admin.id });
  await recordDamage(db, { variantId: items[7].variantId, locationId: location.id, quantity: 1, reason: 'Damaged clasp', createdBy: admin.id });
  const count = await createStockCount(db, { locationId: location.id, variantIds: [items[0].variantId, items[1].variantId], createdBy: admin.id, notes: 'Demo spot count, awaiting completion' });
  const firstLine = await db.get('SELECT id FROM retail_stock_count_lines WHERE retail_stock_count_id=? ORDER BY id LIMIT 1', [count.id]);
  await setCountQuantity(db, count.id, firstLine.id, { physicalQuantity: 27, countedBy: cashier.id });
  const dept = await createDepartment(db, { name: 'Store Operations' });
  const designation = await createDesignation(db, { name: 'Sales Associate', department_id: dept.id });
  await db.run('UPDATE users SET department_id=?,designation_id=? WHERE id=?', [dept.id, designation.id, cashier.id]);
  for (const offset of [-7, -3, 0]) {
    await saveAttendanceRegister(db, { business_date: dateOffset(offset), entries: [{ user_id: cashier.id, status: 'present' }] }, admin.id);
  }
  await recordAdvance(db, { employee_id: cashier.id, amount: 800, method: 'cash', note: 'Demo employee advance' }, admin.id);
  await recordPayment(db, { employee_id: cashier.id, amount: 2800, gross_amount: 3200, advance_deduction: 400,
    period_label: 'Demo weekly shift pay', method: 'cash' }, admin.id);
  await expense(day, 'Counter cleaning supplies', 220, 'Operations');
  await paySupplier(db, { supplier_id: suppliers[0], amount: 600, method: 'cash', created_by: admin.id,
    external_ref: 'demo-supplier-payment', note: 'Partial settlement of the opening stock invoice' });
  await addBusinessInvestment(db, { amount: 15000, date: today, note: 'Demo owner contribution for restocking', createdBy: admin.id });
  await createSavingsDeposit(db, { source_account: 'cash', destination_name: 'Demo cooperative savings', amount: 500,
    reference_number: 'DEMO-SAVE-001', notes: 'Weekly savings transfer' }, admin.id);
  const bankId = await primaryBankAccountId(db);
  const bank = await reconciliationView(db, bankId);
  for (const line of bank.lines.slice(0, 3)) await toggleReconciled(db, line.id, true);
  const clearedBank = await reconciliationView(db, bankId);
  await finalizeReconciliation(db, { bank_account_id: bankId, statement_date: today, statement_balance: clearedBank.clearedBalance,
    note: 'Demo statement. More recent receipts are still uncleared.', created_by: admin.id });

  console.log('Creating pickup, delivery, cancelled orders and product reviews');
  await db.run(`INSERT INTO promotions(name,code,description,offer_type,discount_type,discount_value,scope,channels,is_active,created_by)
    VALUES ('Demo welcome offer','DEMO10','10% off a demo order','discount','percent',10,'order',?,1,?)`,
  [JSON.stringify(['retail_pos', 'website']), admin.id]);
  await savePriceList(db, { name: 'Demo online accessory price', code: 'DEMO-WEB', channel: 'online',
    reason: 'Demonstrate channel-specific price resolution', items: [{ variant_id: items[5].variantId, fixed_price: 199 }] }, admin.id);
  const onlineOrders = [];
  for (const [i, state] of ['DELIVERED', 'READY', 'CONFIRMED', 'CANCELLED'].entries()) {
    const customerName = ['Maya Demo', 'Asha Demo', 'Guest Pickup Demo', 'Guest Cancel Demo'][i];
    const input = {
      lines: [{ variant_id: items[i + 2].variantId, quantity: 1 }],
      customer_name: customerName, customer_phone: '980000010' + i,
      fulfillment_type: i === 1 ? 'DELIVERY' : 'PICKUP', payment_method: i === 1 ? 'online' : 'cash',
      ...(i === 1 ? { shipping_address: 'Demo address, Birendranagar, Surkhet' } : {}),
      ...(i === 0 ? { coupon_code: 'DEMO10' } : {}),
      idempotency_key: 'demo-online-order-' + i,
    };
    const identity = { ownerHash: hashToken('demo-order-owner-' + i), customerId: i < 2 ? customers[i] : null };
    const quote = await quoteOnlineCart(db, input, identity);
    const order = await placePublicOrder(db, { ...input, quote_token: quote.quote_token }, identity);
    if (state === 'READY' || state === 'DELIVERED') {
      await updateOnlineOrderStatus(db, order.id, 'PROCESSING', { actorId: admin.id });
      await updateOnlineOrderStatus(db, order.id, 'READY', { actorId: admin.id });
    }
    if (state === 'DELIVERED') await fulfillOrder(db, order.id, { cashierId: admin.id, paymentVerified: true });
    if (state === 'CANCELLED') await cancelPublicOrder(db, order.id, identity);
    onlineOrders.push({ status: state, order: order.order_number, phone: input.customer_phone });
  }
  for (const [index, name, rating, comment] of [
    [0, 'Maya Demo', 5, 'Easy to clip in and held well through a full shift.'],
    [0, 'Rupa Demo', 4, 'The berry colour looks lovely. A good size for a half-up style.'],
    [2, 'Nisha Demo', 5, 'The gingham looks just like the photo.'],
    [8, 'Bina Demo', 4, 'A nice pop of colour on my tote.'],
    [10, 'Maya Demo', 5, 'I liked the Ruby shade and the soft finish.'],
  ]) {
    const customer = await db.get('SELECT id FROM customers WHERE name=?', [name]);
    const identity = { customerId: customer.id, ownerHash: hashToken('customer:' + customer.id) };
    await addProductReview(db, items[index].productId, identity, { display_name: name, rating, comment });
  }

  const reconciliation = await runRetailReconciliation(db);
  assert.equal(reconciliation.reconciled, true, JSON.stringify(reconciliation));
  console.log(JSON.stringify({
    database: 'databases/' + databaseName,
    products: catalog.length,
    sampleProduct: '/products/' + items[0].slug,
    profile: 'maya.demo',
    onlineOrders,
    reconciliation: 'balanced',
  }, null, 2));
} finally {
  await Database.close();
}
