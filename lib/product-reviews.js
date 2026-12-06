import { ensureRetailCommerceSchema } from '@/lib/retail-commerce-schema.js';
import { commerceError } from '@/lib/retail-storefront.js';
import { ensureRetailOnlineOrderSchema } from '@/lib/retail-online-orders.js';
import { ensureRetailSalesSchema } from '@/lib/retail-sales.js';

const pageSize = 20;
const purchaseSchemas = new WeakMap();

function ensureReviewPurchaseSchema(db) {
  if (db.driver === 'postgres') return Promise.resolve();
  if (!purchaseSchemas.has(db)) {
    purchaseSchemas.set(db, (async () => {
      await ensureRetailSalesSchema(db);
      await ensureRetailOnlineOrderSchema(db);
    })().catch(error => { purchaseSchemas.delete(db); throw error; }));
  }
  return purchaseSchemas.get(db);
}

const purchases = `
  FROM retail_sales s
  JOIN retail_sale_lines l ON l.retail_sale_id=s.id
  JOIN product_variants v ON v.id=l.variant_id
  LEFT JOIN retail_online_orders o ON o.retail_sale_id=s.id
  WHERE s.status='COMPLETED'
    AND NOT EXISTS (SELECT 1 FROM retail_sale_audit a WHERE a.retail_sale_id=s.id AND a.event='VOIDED')
    AND (s.channel<>'online' OR (o.status='DELIVERED' AND o.payment_status='PAID'))
`;

function purchaseOwner(identity) {
  return identity.customerId
    ? { condition: 's.customer_id=?', key: identity.customerId }
    : { condition: 'o.owner_hash=?', key: identity.ownerHash };
}

async function findReviewPurchase(db, productId, identity) {
  const owner = purchaseOwner(identity);
  return db.get(`SELECT s.id ${purchases} AND ${owner.condition} AND v.product_id=?
    ORDER BY s.id DESC LIMIT 1`, [owner.key, productId]);
}

export async function getProductReviewEligibility(db, productId, identity) {
  if (!identity.ownerHash) return 'purchase_required';
  const id = positiveId(productId);
  await ensureReviewPurchaseSchema(db);
  const result = await findReviewPurchase(db, id, identity);
  if (!result) return 'purchase_required';
  const review = await db.get('SELECT id FROM product_reviews WHERE product_id=? AND reviewer_hash=? AND verified_sale_id IS NOT NULL',
    [id, identity.ownerHash]);
  return review ? 'reviewed' : 'eligible';
}

export async function getRecentReviewPrompts(db, identity) {
  if (!identity.customerId || !identity.ownerHash) return [];
  await ensureReviewPurchaseSchema(db);
  const cutoff = db.driver === 'postgres' ? "CURRENT_TIMESTAMP - INTERVAL '30 days'" : "datetime('now','-30 days')";
  const recent = await db.all(`
    WITH bought AS (
      SELECT v.product_id,MAX(COALESCE(o.fulfilled_at,s.completed_at,s.created_at)) AS received_at
      ${purchases}
        AND s.customer_id=?
        AND COALESCE(o.fulfilled_at,s.completed_at,s.created_at)>=${cutoff}
      GROUP BY v.product_id
    )
    SELECT p.id,p.name,p.online_slug AS slug
    FROM bought b
    JOIN products p ON p.id=b.product_id
    JOIN product_categories c ON c.id=p.category_id
    WHERE p.is_available=1 AND c.is_active=1 AND p.online_slug IS NOT NULL AND p.online_slug<>''
      AND NOT EXISTS (SELECT 1 FROM product_reviews r
        WHERE r.product_id=p.id AND r.reviewer_hash=? AND r.verified_sale_id IS NOT NULL)
    ORDER BY b.received_at DESC,p.id DESC
    LIMIT 5
  `, [identity.customerId, identity.ownerHash]);
  return recent;
}


function positiveId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw commerceError('Invalid product review request.');
  return id;
}

export async function getProductReviews(db, productId, before = null) {
  const id = positiveId(productId);
  const cursor = before == null ? null : positiveId(before);
  await ensureRetailCommerceSchema(db);
  const rows = await db.all(`
    WITH reviews AS (
      SELECT id,display_name,rating,comment,verified_sale_id,COUNT(*) OVER () AS review_count,AVG(rating) OVER () AS average_rating
      FROM product_reviews WHERE product_id=?
    )
    SELECT * FROM reviews ${cursor == null ? '' : 'WHERE id<?'}
    ORDER BY id DESC LIMIT ${pageSize + 1}
  `, cursor == null ? [id] : [id, cursor]);
  const reviews = rows.slice(0, pageSize).map(({ id, display_name, rating, comment, verified_sale_id }) => ({ id, display_name, rating, comment, verified: verified_sale_id != null }));
  return {
    reviews,
    count: Number(rows[0]?.review_count ?? 0),
    average: rows.length ? Number(rows[0].average_rating) : null,
    next: rows.length > pageSize ? reviews.at(-1).id : null,
  };
}

export async function addProductReview(db, productId, identity, input) {
  const id = positiveId(productId);
  if (!identity.ownerHash) throw commerceError('A completed purchase is required to review this product.', 403);
  const rating = input.rating;
  const displayName = typeof input.display_name === 'string' ? input.display_name.trim() : '';
  const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw commerceError('Choose a rating from 1 to 5 stars.');
  if (!displayName || displayName.length > 60) throw commerceError('Enter a display name of up to 60 characters.');
  if (!comment || comment.length > 1000) throw commerceError('Enter a comment of up to 1,000 characters.');
  await ensureRetailCommerceSchema(db);
  await ensureReviewPurchaseSchema(db);
  return db.transaction(async tx => {
    const product = await tx.get(`
      SELECT p.id FROM products p
      WHERE p.id=? AND p.is_available=1
        AND EXISTS (SELECT 1 FROM product_categories c WHERE c.id IN (p.category_id,p.online_category_id) AND c.is_active=1)
    `, [id]);
    if (!product) throw commerceError('This product is unavailable for reviews.', 404);
    const purchase = await findReviewPurchase(tx, id, identity);
    if (!purchase) throw commerceError('Only customers who have received this product can review it.', 403);
    const review = await tx.get(`
      INSERT INTO product_reviews (product_id,reviewer_hash,display_name,rating,comment,verified_sale_id)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT (product_id,reviewer_hash) DO UPDATE
      SET display_name=excluded.display_name,rating=excluded.rating,comment=excluded.comment,verified_sale_id=excluded.verified_sale_id
      WHERE product_reviews.verified_sale_id IS NULL
      RETURNING id
    `, [id, identity.ownerHash, displayName, rating, comment, purchase.id]);
    if (!review) throw commerceError('You have already reviewed this product.', 409);
    return getProductReviews(tx, id);
  });
}
