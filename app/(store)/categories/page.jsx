import Link from 'next/link';
import CategoryTile from '@/components/storefront/category-tile.jsx';
import { getStorefrontCategories, isOnlineOrderingEnabled } from '@/lib/storefront.js';
import { getSiteContent } from '@/lib/site-content.js';
import { pageMetadata, siteOrigin } from '@/lib/seo.js';
import Database from '@/lib/db/index';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const [content, origin] = await Promise.all([getSiteContent(Database.getInstance()), siteOrigin()]);
  return pageMetadata({
    origin,
    content,
    title: `All categories | ${content['shop.short_name']}`,
    description: `Browse every category at ${content['shop.name']} in ${content['shop.city']}.`,
    path: '/categories',
  });
}

/** Every storefront category on one page, so the home page can show only a few. */
export default async function CategoriesPage() {
  const [categories, onlineEnabled] = await Promise.all([getStorefrontCategories(), isOnlineOrderingEnabled()]);

  return (
    <>
      <div className="page-banner">
        <div className="wrap">
          <div className="inner">
            <nav className="crumb" aria-label="Breadcrumb">
              <Link href="/">Home</Link> / <span aria-current="page">Categories</span>
            </nav>
            <h1>All categories</h1>
            <p>{categories.length} {categories.length === 1 ? 'category' : 'categories'} of cute little things to explore.</p>
          </div>
        </div>
      </div>
      <section className="wrap shop-section" aria-label="Categories">
        <div className="cat-grid">
          {categories.map((category) => <CategoryTile key={category.slug} category={category} onlineEnabled={onlineEnabled} />)}
        </div>
      </section>
    </>
  );
}
