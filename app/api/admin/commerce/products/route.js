import { ensureRetailCommerceSchema } from '@/lib/retail-commerce-schema.js';
import { NextResponse } from 'next/server';
import Database from '@/lib/db/index';
import { requireAuth, handleRouteError } from '@/lib/api-guard.js';
import { ensureProductVariantsSchema, ensureStandardVariant, findBarcodeConflict, releaseInactiveBarcodes } from '@/lib/product-variants.js';
import { ensureProductCatalogSchema, setVariantAttributes, getVariantAttributes, removeVariant, deleteProduct } from '@/lib/product-catalog.js';
import { attributeSignature } from '@/lib/retail-catalog-matrix.js';
import { lockCatalogWrite } from '@/lib/retail-catalog-lock.js';
import { internalCatalogBarcode } from '@/lib/retail-merchandising.js';
import { settleBarcodes } from '@/lib/shop-barcode.js';
import { getDefaultLocation, getSellableStockBulk } from '@/lib/retail-inventory.js';
import { applyManualAdjustment, ensureRetailInventoryAdjustmentsSchema } from '@/lib/retail-inventory-adjustments.js';
import { mediaUrl } from '@/lib/retail-product-merchandising.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/** Free a code that already sits on this product so it can move to another variant, or onto the product when several variants share it. */
async function releaseBarcodes(tx, productId, codes) {
  const claimed = [...new Set(codes.map((code) => String(code || '').trim()).filter(Boolean))];
  if (!claimed.length) return;
  const marks = claimed.map(() => '?').join(',');
  await tx.run(`UPDATE product_variants SET barcode=NULL WHERE product_id=? AND barcode IN (${marks})`, [productId, ...claimed]);
  await tx.run(`DELETE FROM product_barcodes WHERE barcode IN (${marks}) AND (product_id=? OR variant_id IN (SELECT id FROM product_variants WHERE product_id=?))`, [...claimed, productId, productId]);
}

function listedPhotos(row) {
  const raw = Array.isArray(row?.images) ? row.images : (row?.image_url ? [row.image_url] : []);
  return raw.map((url) => String(url || '').trim()).filter(Boolean);
}

/** Replace every photo for the product (variantId null) or for one variant. The first is the main photo. */
async function syncGallery(tx, productId, variantId, urls, alt) {
  const clean = [];
  for (const url of urls) {
    const safe = mediaUrl(url);
    if (!clean.includes(safe)) clean.push(safe);
  }
  if (variantId == null) await tx.run('DELETE FROM retail_product_media WHERE product_id=? AND variant_id IS NULL', [productId]);
  else await tx.run('DELETE FROM retail_product_media WHERE product_id=? AND variant_id=?', [productId, variantId]);
  const label = String(alt || '').trim() || 'Product photo';
  for (const [index, url] of clean.entries()) {
    await tx.run('INSERT INTO retail_product_media(product_id,variant_id,url,alt,display_order,is_primary) VALUES (?,?,?,?,?,?)', [productId, variantId, url, label, index, index === 0 ? 1 : 0]);
  }
}

function variantPhotos(variant) {
  if (Array.isArray(variant.images)) return variant.images.map((url) => String(url || '').trim()).filter(Boolean);
  if (Object.hasOwn(variant, 'image_url')) return [variant.image_url].map((url) => String(url || '').trim()).filter(Boolean);
  return null;
}
export async function GET(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier', 'manager'], permission: 'catalog.view' });
    if (auth.error) return auth.error;await ensureRetailCommerceSchema(Database.getInstance());
    const db = Database.getInstance();
    await ensureProductCatalogSchema(db);
    const id = Number(new URL(request.url).searchParams.get('id'));
    const product = await db.get('SELECT p.id,p.name,p.base_price,p.barcode,p.brand,p.description,p.image_url,p.category_id,p.is_available,p.online_enabled,p.unit,c.name AS category_name FROM products p LEFT JOIN product_categories c ON c.id=p.category_id WHERE p.id=?', [id]);
    if (!product) throw bad('Product not found.', 404);
    // Removed SKUs stay in the table for history; the editor only shows live ones.
    const allVariants = await db.all('SELECT id,variant_name,price,sku,barcode,mrp,wholesale_price,tax_category,tracking_mode,reorder_point,reorder_quantity,is_default,merchandising_active FROM product_variants WHERE product_id=? ORDER BY is_default DESC,id LIMIT 400', [id]);
    const live = allVariants.filter((variant) => Number(variant.merchandising_active ?? 1) === 1);
    product.variants = (live.length ? live : allVariants).slice(0, 200);
    const attributes = await db.all(`SELECT vav.variant_id, a.name AS attribute, av.value
      FROM variant_attribute_values vav
      JOIN product_attributes a ON a.id=vav.attribute_id
      JOIN product_attribute_values av ON av.id=vav.attribute_value_id
      WHERE vav.variant_id IN (SELECT id FROM product_variants WHERE product_id=?)`, [id]);
    const byVariant = new Map();
    for (const row of attributes) byVariant.set(row.variant_id, { ...byVariant.get(row.variant_id), [row.attribute]: row.value });
    const photos = await db.all('SELECT variant_id, url FROM retail_product_media WHERE product_id=? ORDER BY is_primary DESC, display_order, id', [id]);
    const productImages = [];
    const photosOf = new Map();
    for (const row of photos) {
      if (row.variant_id == null) productImages.push(row.url);
      else {
        const list = photosOf.get(Number(row.variant_id)) || [];
        list.push(row.url);
        photosOf.set(Number(row.variant_id), list);
      }
    }
    product.images = productImages.length ? productImages : (product.image_url ? [product.image_url] : []);
    const sharedBarcode = String(product.barcode || '').trim();
    for (const variant of product.variants) {
      variant.attributes = byVariant.get(variant.id) || {};
      variant.images = photosOf.get(Number(variant.id)) || [];
      variant.image_url = variant.images[0] || '';
      if (!String(variant.barcode || '').trim() && sharedBarcode) variant.barcode = sharedBarcode;
    }
    const location = await getDefaultLocation(db);
    const stock = await getSellableStockBulk(db, product.variants.map((variant) => variant.id), { locationId: location.id });
    product.variants = product.variants.map((variant) => ({ ...variant, available_stock: stock[variant.id] || 0 }));
    product.barcodes = await db.all('SELECT id,variant_id,barcode,barcode_type,is_primary FROM product_barcodes WHERE product_id=? OR variant_id IN (SELECT id FROM product_variants WHERE product_id=?) ORDER BY id LIMIT 200', [id, id]);
    return NextResponse.json({ product });
  } catch (error) { return handleRouteError(error, 'Could not load product.'); }
}
/** Stock typed on the create form: whole, non-negative pieces, and an optional cost each. */
function openingStockOf(row) {
  const stock = row.stock === '' || row.stock == null ? 0 : Number(row.stock);
  if (!Number.isInteger(stock) || stock < 0) throw bad('Opening stock must be a whole number of pieces, 0 or more.');
  const cost = row.cost === '' || row.cost == null ? null : Number(row.cost);
  if (cost != null && (!Number.isFinite(cost) || cost < 0)) throw bad('Cost each must be a non-negative number.');
  return { stock, cost };
}

/**
 * Creates a product with its variants and the stock already on the shelf, in
 * one transaction: either everything is saved or nothing is.
 *
 * Without `variants` the product gets one standard SKU priced at `price`.
 * With `variants` ([{ variant_name, price, barcode, mrp, stock, cost }]) each
 * row becomes its own SKU with its own barcode and opening stock.
 */
export async function POST(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'catalog.manage' });
    if (auth.error) return auth.error;await ensureRetailCommerceSchema(Database.getInstance());
    const data = await request.json();
    const name = String(data.name || '').trim();
    const rows = Array.isArray(data.variants) ? data.variants.filter((v) => String(v.variant_name || '').trim()) : [];
    if (rows.length > 200) throw bad('Add up to 200 variants at a time.');
    const price = rows.length ? Number(rows[0].price) : Number(data.price);
    if (!name || !Number.isFinite(price) || price < 0) throw bad('Name and a valid non-negative selling price are required.');
    for (const row of rows) {
      if (!Number.isFinite(Number(row.price)) || Number(row.price) < 0) throw bad(`“${row.variant_name}” needs a valid selling price.`);
      if (row.mrp !== '' && row.mrp != null && (!Number.isFinite(Number(row.mrp)) || Number(row.mrp) < 0)) throw bad(`“${row.variant_name}” has an invalid MRP.`);
    }
    const wholesaleOf = (row) => {
      if (row.wholesale_price === '' || row.wholesale_price == null) return null;
      const value = Number(row.wholesale_price);
      if (!Number.isFinite(value) || value < 0) throw bad('Wholesale price must be a non-negative number.');
      return value;
    };
    const wholesale = (rows.length ? rows : [data]).map(wholesaleOf);
    const names = rows.map((row) => String(row.variant_name).trim().toLowerCase());
    if (new Set(names).size !== names.length) throw bad('Two variants have the same name.');
    // Photos are optional. The product and each variant can have several; the first of each set is the main one.
    const images = listedPhotos(data);
    const variantImageLists = rows.map((row) => listedPhotos(row));
    if (images.length + variantImageLists.reduce((count, list) => count + list.length, 0) > 30) throw bad('Use at most 30 photos for one product.');
    const mainImage = images[0] ? mediaUrl(images[0]) : (variantImageLists.find((list) => list.length)?.[0] ? mediaUrl(variantImageLists.find((list) => list.length)[0]) : null);
    const stockRows = (rows.length ? rows : [data]).map(openingStockOf);
    if (stockRows.some((row) => row.stock > 0)) {
      const stockAuth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'retail_inventory.adjust' });
      if (stockAuth.error) return stockAuth.error;
      const costAuth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'retail_inventory.view_cost' });
      if (costAuth.error) for (const row of stockRows) row.cost = null;
    }
    const db = Database.getInstance();
    await ensureProductVariantsSchema(db);
    await ensureProductCatalogSchema(db);
    await ensureRetailInventoryAdjustmentsSchema(db);
    // No barcode typed = the shop's own 13-digit code. The same code may be used on several variants.
    const requested = (rows.length ? rows : [data]).map((row) => String(row.barcode || '').trim() || internalCatalogBarcode());
    const settled = settleBarcodes(requested);
    const created = await db.transaction(async (tx) => {
      await lockCatalogWrite(tx);
      await releaseInactiveBarcodes(tx, requested);
      const conflict = await findBarcodeConflict(tx, [...new Set(requested)]);
      if (conflict) throw bad(`Barcode ${conflict} already belongs to a product.`, 409);
      let categoryId = data.category_id;
      if (categoryId) {
        const selected = await tx.get('SELECT id FROM product_categories WHERE id=?', [Number(categoryId)]);
        if (!selected) throw bad('Choose an existing category.');
        categoryId = selected.id;
      }
      if (!categoryId) {
        const category = await tx.get("SELECT id FROM product_categories WHERE name='Uncategorized' ORDER BY id LIMIT 1");
        categoryId = category?.id || (await tx.run("INSERT INTO product_categories(name,online_enabled) VALUES ('Uncategorized',1)")).lastInsertRowid;
      }
      const mrp = data.mrp === '' || data.mrp == null ? null : Number(data.mrp);
      if (!rows.length && mrp != null && (!Number.isFinite(mrp) || mrp < 0)) throw bad('MRP must be a non-negative number.');
      const result = await tx.run('INSERT INTO products(name,base_price,barcode,is_available,online_enabled,category_id,brand,image_url,description) VALUES (?,?,?,1,1,?,?,?,?)', [name, price, settled.productBarcode, categoryId, String(data.brand || '').trim() || null, mainImage, String(data.description || '').trim() || null]);
      const productId = result.lastInsertRowid;
      let variantIds;
      if (!rows.length) {
        const [standard] = await ensureStandardVariant(tx, productId, { price });
        await tx.run('UPDATE product_variants SET barcode=?,mrp=?,wholesale_price=? WHERE product_id=?', [settled.stored[0], mrp, wholesale[0], productId]);
        variantIds = [standard.id];
      } else {
        variantIds = [];
        for (const [index, row] of rows.entries()) {
          const created = await tx.run(
            'INSERT INTO product_variants(product_id,variant_name,price,price_modifier,is_default,barcode,mrp,wholesale_price,tracking_mode) VALUES (?,?,?,0,?,?,?,?,?)',
            [productId, String(row.variant_name).trim(), Number(row.price), index === 0 ? 1 : 0, settled.stored[index], row.mrp === '' || row.mrp == null ? null : Number(row.mrp), wholesale[index], 'none']
          );
          variantIds.push(created.lastInsertRowid);
          if (row.attributes && typeof row.attributes === 'object' && !Array.isArray(row.attributes)) await setVariantAttributes(tx, created.lastInsertRowid, row.attributes);
        }
      }
      await syncGallery(tx, productId, null, images, name);
      for (const [index, list] of variantImageLists.entries()) await syncGallery(tx, productId, variantIds[index], list, rows[index]?.variant_name || name);
      for (const [index, row] of stockRows.entries()) {
        if (!row.stock) continue;
        await applyManualAdjustment(tx, {
          variantId: variantIds[index], quantity: row.stock, reason: 'OPENING_STOCK', unitCost: row.cost,
          notes: 'Opening stock entered with the new product', createdBy: auth.user.id,
        });
      }
      return { productId, variantIds };
    });
    return NextResponse.json({ id: created.productId, variant_ids: created.variantIds }, { status: 201 });
  } catch (error) { return handleRouteError(error, 'Could not create product.'); }
}
export async function PUT(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'catalog.manage' });
    if (auth.error) return auth.error;await ensureRetailCommerceSchema(Database.getInstance());
    const data = await request.json();
    if (!String(data.name || '').trim()) throw bad('Product name is required.');
    const db = Database.getInstance();
    await ensureProductCatalogSchema(db);
    const removed = { deleted: 0, archived: 0 };
    await db.transaction(async (tx) => {
      await lockCatalogWrite(tx);
      const lock = tx.driver === 'postgres' ? ' FOR UPDATE' : '';
      const product = await tx.get(`SELECT id FROM products WHERE id=?${lock}`, [data.id]);
      if (!product) throw bad('Product not found.', 404);
      let categoryId = data.category_id;
      if (categoryId) {
        const selected = await tx.get('SELECT id FROM product_categories WHERE id=?', [Number(categoryId)]);
        if (!selected) throw bad('Choose an existing category.');
        categoryId = selected.id;
      } else {
        const fallback = await tx.get("SELECT id FROM product_categories WHERE name='Uncategorized' ORDER BY id LIMIT 1");
        categoryId = fallback?.id || (await tx.run("INSERT INTO product_categories(name,online_enabled) VALUES ('Uncategorized',1)")).lastInsertRowid;
      }
      const variants = await tx.all('SELECT id,sku,tracking_mode,barcode FROM product_variants WHERE product_id=?', [data.id]);
      if (!Array.isArray(data.variants) || !data.variants.length || data.variants.length > 200) throw bad('Save between 1 and 200 SKUs at a time.');
      const removeIds = [...new Set((Array.isArray(data.remove_variant_ids) ? data.remove_variant_ids : []).map(Number))];
      if (removeIds.some((rid) => !variants.some((row) => Number(row.id) === rid) || data.variants.some((v) => Number(v.id) === rid))) throw bad('A removed version does not belong to this product.');
      const requested = data.variants.map((variant) => String(variant.barcode || '').trim() || internalCatalogBarcode());
      const settled = settleBarcodes(requested);
      const photoCount = (Array.isArray(data.images) ? listedPhotos(data).length : 0) + data.variants.reduce((count, variant) => count + (variantPhotos(variant)?.length || 0), 0);
      if (photoCount > 30) throw bad('Use at most 30 photos for one product.');
      await releaseInactiveBarcodes(tx, requested, data.id);
      const conflict = await findBarcodeConflict(tx, [...new Set(requested)], data.id);
      if (conflict) throw bad(`Barcode ${conflict} already belongs to another product.`, 409);
      await releaseBarcodes(tx, data.id, requested);
      for (const [index, variant] of data.variants.entries()) {
        const sku = String(variant.sku || '').trim() || null;
        if (sku && await tx.get('SELECT id FROM product_variants WHERE sku=? AND id<>?', [sku, Number(variant.id) || -1])) throw bad(`SKU ${sku} is already in use.`, 409);
        for (const key of ['price', 'mrp', 'wholesale_price', 'reorder_point', 'reorder_quantity']) if (variant[key] != null && variant[key] !== '' && (!Number.isFinite(Number(variant[key])) || Number(variant[key]) < 0)) throw bad('Prices and reorder values must be non-negative.');
        if (!variant.id) {
          if (!variant.variant_name?.trim() || !Number.isFinite(Number(variant.price)) || Number(variant.price) < 0) throw bad('New SKU needs a name and valid price.');
          if (!['none','batch','serial'].includes(variant.tracking_mode)) throw bad('Choose a supported tracking mode.');
          const created = await tx.run('INSERT INTO product_variants(product_id,variant_name,price,price_modifier,is_default,sku,barcode,tracking_mode,mrp,wholesale_price,tax_category,reorder_point,reorder_quantity) VALUES (?,?,?,0,0,?,?,?,?,?,?,?,?)', [data.id,variant.variant_name.trim(),Number(variant.price),sku,settled.stored[index],variant.tracking_mode,variant.mrp || null,variant.wholesale_price || null,variant.tax_category || null,variant.reorder_point || 0,variant.reorder_quantity || 0]);
          if (variant.attributes) await setVariantAttributes(tx, created.lastInsertRowid, variant.attributes);
          const createdPhotos = variantPhotos(variant);
          if (createdPhotos) await syncGallery(tx, data.id, created.lastInsertRowid, createdPhotos, variant.variant_name);
          continue;
        }
        const existing = variants.find((row) => Number(row.id) === Number(variant.id));
        if (!existing) throw bad('SKU does not belong to this product.');
        const priorAttributes=Object.fromEntries((await getVariantAttributes(tx,variant.id)).map(row=>[row.attribute,row.value]));
        if(existing.sku!==sku||(variant.attributes&&attributeSignature(priorAttributes)!==attributeSignature(variant.attributes))){
          const used=await tx.get('SELECT id FROM inventory_movements WHERE variant_id=? LIMIT 1',[variant.id])||await tx.get('SELECT id FROM retail_sale_lines WHERE variant_id=? LIMIT 1',[variant.id]);
          if(used)throw bad(`“${variant.variant_name || 'This version'}” has already been sold or stocked, so its size, colour and SKU can't change. Remove it and keep a new version instead.`,409);
        }
        if (!['none', 'batch', 'serial'].includes(variant.tracking_mode)) throw bad('Choose a supported tracking mode.');
        if (existing.tracking_mode !== variant.tracking_mode) {
          const used = await tx.get('SELECT id FROM inventory_movements WHERE variant_id=? LIMIT 1', [variant.id]);
          if (used) throw bad('Tracking cannot change after stock movements. Create a separate SKU for the new tracking policy.', 409);
          if (!data.confirm_tracking) throw bad('Confirm the tracking change before saving.');
        }
        await tx.run('UPDATE product_variants SET variant_name=?,sku=?,price=?,mrp=?,wholesale_price=?,tax_category=?,reorder_point=?,reorder_quantity=?,tracking_mode=?,barcode=? WHERE id=? AND product_id=?', [variant.variant_name || 'Standard', sku, Number(variant.price), variant.mrp || null, variant.wholesale_price || null, variant.tax_category || null, variant.reorder_point || 0, variant.reorder_quantity || 0, variant.tracking_mode, settled.stored[index], variant.id, data.id]);
        if (variant.attributes) await setVariantAttributes(tx, variant.id, variant.attributes);
        const keptPhotos = variantPhotos(variant);
        if (keptPhotos) await syncGallery(tx, data.id, variant.id, keptPhotos, variant.variant_name);
      }
      for (const rid of removeIds) removed[await removeVariant(tx, rid)] += 1;
      if (!await tx.get('SELECT id FROM product_variants WHERE product_id=? AND merchandising_active=1 LIMIT 1', [data.id])) throw bad('Keep at least one version. To stop selling this product, use Delete product.');
      // One variant: the code sits on the product too. Several variants sharing a code: it sits
      // only on the product. Several different codes: the product row has none.
      await tx.run('UPDATE products SET barcode=? WHERE id=?', [settled.productBarcode, data.id]);
      // The default SKU may have been removed; the oldest live one takes over.
      await tx.run('UPDATE product_variants SET is_default=1 WHERE id=(SELECT id FROM product_variants WHERE product_id=? AND merchandising_active=1 ORDER BY id LIMIT 1) AND NOT EXISTS(SELECT 1 FROM product_variants WHERE product_id=? AND merchandising_active=1 AND is_default=1)', [data.id, data.id]);
      const productPhotos = Array.isArray(data.images) ? listedPhotos(data) : null;
      if (productPhotos) await syncGallery(tx, data.id, null, productPhotos, data.name);
      const mainImage = productPhotos ? (productPhotos[0] ? mediaUrl(productPhotos[0]) : null) : (data.image_url ? mediaUrl(data.image_url) : null);
      await tx.run('UPDATE products SET name=?,category_id=?,brand=?,description=?,image_url=?,is_available=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [data.name.trim(), categoryId, data.brand || null, data.description || null, mainImage, data.is_available ? 1 : 0, data.id]);
      if (data.online_enabled !== undefined) await tx.run('UPDATE products SET online_enabled=? WHERE id=?', [data.online_enabled ? 1 : 0, data.id]);
      await tx.run('UPDATE products SET base_price=(SELECT price FROM product_variants WHERE product_id=? AND merchandising_active=1 ORDER BY is_default DESC,id LIMIT 1) WHERE id=?', [data.id, data.id]);
    });
    return NextResponse.json({ id: data.id, removed });
  } catch (error) { return handleRouteError(error, 'Could not save product.'); }
}
/** Deletes a never-used product; one with sales or stock history is taken off sale instead. */
/** Quick switch from the product list: { id, online_enabled }. */
export async function PATCH(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'catalog.manage' });
    if (auth.error) return auth.error;
    const data = await request.json();
    const result = await Database.getInstance().run('UPDATE products SET online_enabled=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [data.online_enabled ? 1 : 0, Number(data.id)]);
    if (!result.changes) throw bad('Product not found.', 404);
    return NextResponse.json({ ok: true });
  } catch (error) { return handleRouteError(error, 'Could not change online selling.'); }
}
export async function DELETE(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'catalog.manage' });
    if (auth.error) return auth.error;
    const db = Database.getInstance();
    await ensureRetailCommerceSchema(db);
    const id = Number(new URL(request.url).searchParams.get('id'));
    const result = await db.transaction(async (tx) => {
      await lockCatalogWrite(tx);
      const product = await tx.get('SELECT id FROM products WHERE id=?', [id]);
      if (!product) throw bad('Product not found.', 404);
      return deleteProduct(tx, id);
    });
    return NextResponse.json({ id, result });
  } catch (error) { return handleRouteError(error, 'Could not delete product.'); }
}
